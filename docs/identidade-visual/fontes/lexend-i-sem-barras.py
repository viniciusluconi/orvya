"""Troca o "I" maiúsculo da Lexend (viga com barras em cima e embaixo) por uma haste simples, em todos os pesos."""
from fontTools.ttLib import TTFont
from fontTools.ttLib.tables._g_l_y_f import Glyph, GlyphCoordinates
from fontTools.ttLib.tables import ttProgram
from fontTools.varLib.iup import iup_delta
import sys

def full_deltas(tv, coords, ends):
    """Deltas de todos os pontos (os omitidos são interpolados pelo IUP); os 4 pontos fantasmas vêm por último."""
    d = list(tv.coordinates)
    n = len(coords)
    contour = [(x if x is not None else None) for x in d[:n]]
    if any(v is None for v in contour):
        # iup_delta pede deltas presentes; usa a função do gvar
        from fontTools.varLib.iup import iup_delta_optimize  # noqa
        contour = _iup(contour, coords, ends)
    phantom = [v if v is not None else (0, 0) for v in d[n:]]
    return contour, phantom

def _iup(deltas, coords, ends):
    # Interpolação IUP por contorno (mesma regra do rasterizador).
    out = [None] * len(deltas)
    start = 0
    for end in ends:
        idx = list(range(start, end + 1))
        known = [i for i in idx if deltas[i] is not None]
        if not known:
            for i in idx: out[i] = (0, 0)
        else:
            for i in idx:
                if deltas[i] is not None:
                    out[i] = deltas[i]; continue
                # vizinhos conhecidos anterior e seguinte no contorno
                k = idx.index(i)
                prev = next(idx[(k - j) % len(idx)] for j in range(1, len(idx)) if deltas[idx[(k - j) % len(idx)]] is not None)
                nxt = next(idx[(k + j) % len(idx)] for j in range(1, len(idx)) if deltas[idx[(k + j) % len(idx)]] is not None)
                res = []
                for axis in (0, 1):
                    c = coords[i][axis]; c1 = coords[prev][axis]; c2 = coords[nxt][axis]
                    d1 = deltas[prev][axis]; d2 = deltas[nxt][axis]
                    if c1 > c2: c1, c2, d1, d2 = c2, c1, d2, d1
                    if c1 == c2:
                        res.append(d1 if d1 == d2 else 0)
                    elif c <= c1: res.append(d1)
                    elif c >= c2: res.append(d2)
                    else: res.append(d1 + (d2 - d1) * (c - c1) / (c2 - c1))
                out[i] = tuple(res)
        start = end + 1
    return out

def main(src, dst):
    f = TTFont(src)
    glyf, gvar, hmtx = f['glyf'], f['gvar'], f['hmtx']
    g = glyf['I']
    coords, ends, _ = g.getCoordinates(glyf)
    coords = list(coords)
    assert len(coords) == 12 and list(ends) == [11], (len(coords), ends)
    old_adv, old_lsb = hmtx['I']
    L, Ls, Rs, R = coords[0][0], coords[2][0], coords[9][0], coords[11][0]   # 72, 185, 293, 406
    yb, yt = coords[0][1], coords[5][1]                                       # 0, 700
    stem = Rs - Ls
    new_adv = old_adv - (Ls - L) - (R - Rs)
    newL, newR = L, L + stem
    # Deltas novos de cada região do gvar
    adv_delta_change = []  # (axes, d_oldAdv, d_newAdv) para os acentos
    new_vars = []
    for tv in gvar.variations['I']:
        contour, phantom = full_deltas(tv, coords, ends)
        dL = contour[0][0]; dLs = contour[2][0]; dRs = contour[9][0]; dR = contour[11][0]
        dyb = contour[0][1]; dyt = contour[5][1]
        dw = dRs - dLs
        d_old_adv = phantom[1][0] - phantom[0][0]
        rsb_change = d_old_adv - dR
        d_new_adv = dL + dw + rsb_change
        pts = [(dL, dyb), (dL, dyt), (dL + dw, dyt), (dL + dw, dyb)]
        ph = [phantom[0], (phantom[0][0] + d_new_adv, phantom[1][1]), phantom[2], phantom[3]]
        tv.coordinates = [(round(x), round(y)) for x, y in pts + ph]
        new_vars.append(tv)
        adv_delta_change.append((dict(tv.axes), d_old_adv, d_new_adv))
    gvar.variations['I'] = new_vars
    # Contorno novo: haste de (newL, yb) a (newR, yt), no sentido horário como o original
    ng = Glyph()
    ng.numberOfContours = 1
    ng.coordinates = GlyphCoordinates([(newL, yb), (newL, yt), (newR, yt), (newR, yb)])
    ng.endPtsOfContours = [3]
    ng.flags = bytearray([1, 1, 1, 1])
    ng.program = ttProgram.Program(); ng.program.fromBytecode(b'')
    ng.recalcBounds(glyf)
    glyf['I'] = ng
    hmtx['I'] = (new_adv, newL)
    # Compostos com o I (Í, Ì, Î, Ï, Ĩ, Ī, Į, İ…): avanço igual ao do I e acentos recentrados.
    shift = (new_adv - old_adv) / 2
    fixed = []
    for name in f.getGlyphOrder():
        cg = glyf[name]
        if not cg.isComposite() or not cg.components or cg.components[0].glyphName != 'I':
            continue
        if hmtx[name][0] != old_adv:
            continue
        for comp in cg.components[1:]:
            comp.x = round(comp.x + shift)
        cg.recalcBounds(glyf)
        hmtx[name] = (new_adv, cg.xMin)
        ncomp = len(cg.components)
        for tv in gvar.variations.get(name, []):
            d = list(tv.coordinates)
            d = [v if v is not None else (0, 0) for v in d]
            # Mesma região do I? usa a mudança do avanço dela; senão, mantém.
            match = next((c for c in adv_delta_change if c[0] == dict(tv.axes)), None)
            if match:
                _, d_old, d_new = match
                for k in range(1, ncomp):
                    d[k] = (round(d[k][0] + (d_new - d_old) / 2), d[k][1])
                lp = d[ncomp]
                d[ncomp + 1] = (round(lp[0] + d_new), d[ncomp + 1][1])
            tv.coordinates = d
        fixed.append(name)
    # Sem o HVAR, os navegadores tiram os avanços dos pontos fantasmas do gvar (que agora estão certos).
    if 'HVAR' in f:
        del f['HVAR']
    f.flavor = 'woff2'
    f.save(dst)
    print(src.split('/')[-1], '-> I', old_adv, '->', new_adv, 'haste', stem, 'compostos', fixed)

main(sys.argv[1], sys.argv[2])
