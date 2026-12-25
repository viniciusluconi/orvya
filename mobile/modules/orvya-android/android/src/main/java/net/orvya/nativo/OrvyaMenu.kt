package net.orvya.nativo

import android.content.Context
import android.content.res.ColorStateList
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.ColorFilter
import android.graphics.Matrix
import android.graphics.Paint
import android.graphics.Path
import android.graphics.PixelFormat
import android.graphics.Rect
import android.graphics.Typeface
import android.graphics.drawable.Drawable
import android.graphics.drawable.GradientDrawable
import android.graphics.drawable.RippleDrawable
import android.text.TextUtils
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.widget.BaseAdapter
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.ListPopupWindow
import android.widget.TextView
import androidx.core.graphics.PathParser
import androidx.core.view.ViewCompat
import com.facebook.react.common.assets.ReactFontManager
import expo.modules.kotlin.records.Field
import expo.modules.kotlin.records.Record

class MenuItem : Record {
  @Field val label: String = ""
  @Field val description: String? = null
  /** Desenho do ícone na grade de 24, o mesmo das telas. */
  @Field val icon: String? = null
  @Field val filled: Boolean = false
  @Field val danger: Boolean = false
  @Field val disabled: Boolean = false
  @Field val selected: Boolean = false
  /** Começa outro grupo, com uma linha em cima. */
  @Field val divided: Boolean = false
}

class MenuContent : Record {
  @Field val title: String? = null
  @Field val items: List<MenuItem> = emptyList()
  /** Cores do tema de agora, em texto. */
  @Field val colors: Map<String, String> = emptyMap()
  @Field val stroke: Float = 2f
}

/** Lista suspensa do sistema (`ListPopupWindow`), que sai do botão, com as cores, a letra e os ícones do app. */
class OrvyaMenu(
  private val anchor: View,
  private val content: MenuContent,
  private val onClose: (Int) -> Unit,
) {
  private sealed interface Entry
  private data class Title(val text: String) : Entry
  private data object Line : Entry
  private data class Option(val item: MenuItem, val position: Int) : Entry

  private val context: Context = anchor.context
  private val density = context.resources.displayMetrics.density
  private val popup = ListPopupWindow(context)
  private var chosen = -1

  private val entries: List<Entry> = buildList {
    content.title?.takeIf { it.isNotEmpty() }?.let { add(Title(it)) }
    content.items.forEachIndexed { index, item ->
      if (item.divided && index > 0) add(Line)
      add(Option(item, index))
    }
  }

  private fun dp(value: Float) = (value * density).toInt()
  private fun color(name: String) = Color.parseColor(content.colors[name] ?: "#808080")
  private fun font(weight: Int): Typeface =
    ReactFontManager.getInstance().getTypeface("Inter", weight, false, context.assets)

  fun show() {
    val adapter = Adapter()
    val screen = context.resources.displayMetrics.widthPixels
    popup.anchorView = anchor
    popup.isModal = true
    popup.setAdapter(adapter)
    popup.width = widthOf(adapter).coerceAtMost(screen - dp(32f))
    popup.verticalOffset = dp(4f)
    val place = IntArray(2).also { anchor.getLocationInWindow(it) }
    val atEnd = place[0] + anchor.width / 2 > anchor.rootView.width / 2 && anchor.width < popup.width
    // Preso a uma linha inteira, ele não encosta na borda da tela.
    if (anchor.width > popup.width * 1.4) popup.horizontalOffset = if (atEnd) -dp(12f) else dp(12f)
    popup.setDropDownGravity(if (atEnd) Gravity.END else Gravity.START)
    popup.setBackgroundDrawable(
      // O respiro de dentro por aqui, e não por `setPadding`, que só existe do Android 10 em diante.
      object : GradientDrawable() {
        override fun getPadding(padding: Rect): Boolean {
          padding.set(0, dp(6f), 0, dp(6f))
          return true
        }
      }.apply {
        cornerRadius = 22 * density
        setColor(color("background"))
      },
    )
    popup.setOnItemClickListener { _, _, index, _ ->
      chosen = (entries[index] as? Option)?.position ?: -1
      popup.dismiss()
    }
    popup.setOnDismissListener { onClose(chosen) }
    popup.show()
    popup.listView?.apply {
      divider = null
      // A resposta ao toque é a de cada linha, já com o recuo e o canto dela.
      setSelector(android.R.color.transparent)
      isVerticalScrollBarEnabled = false
      overScrollMode = View.OVER_SCROLL_IF_CONTENT_SCROLLS
    }
  }

  fun dismiss() = popup.dismiss()

  private fun widthOf(adapter: Adapter): Int {
    val free = View.MeasureSpec.makeMeasureSpec(0, View.MeasureSpec.UNSPECIFIED)
    val parent = LinearLayout(context)
    val widest = entries.indices.maxOf { index ->
      adapter.getView(index, null, parent).also { it.measure(free, free) }.measuredWidth
    }
    return widest.coerceIn(dp(200f), dp(320f))
  }

  private inner class Adapter : BaseAdapter() {
    override fun getCount() = entries.size
    override fun getItem(position: Int) = entries[position]
    override fun getItemId(position: Int) = position.toLong()
    override fun areAllItemsEnabled() = false
    override fun isEnabled(position: Int) = (entries[position] as? Option)?.item?.disabled == false
    override fun getItemViewType(position: Int) = View.NO_ID

    override fun getView(position: Int, convertView: View?, parent: ViewGroup): View =
      when (val entry = entries[position]) {
        is Title -> text(entry.text, 13f, 600, "muted", 2).apply {
          setPadding(dp(18f), dp(8f), dp(18f), dp(6f))
        }
        Line -> LinearLayout(context).apply {
          setPadding(dp(18f), dp(6f), dp(18f), dp(6f))
          addView(View(context).apply { setBackgroundColor(color("border")) }, LinearLayout.LayoutParams(-1, 1.coerceAtLeast(dp(0.5f))))
          importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO
        }
        is Option -> optionView(entry.item)
      }
  }

  private fun optionView(item: MenuItem): View {
    val tone = if (item.danger) "danger" else "text"
    return LinearLayout(context).apply {
      orientation = LinearLayout.HORIZONTAL
      gravity = Gravity.CENTER_VERTICAL
      minimumHeight = dp(48f)
      setPadding(dp(18f), dp(8f), dp(18f), dp(8f))
      alpha = if (item.disabled) 0.4f else 1f
      background = RippleDrawable(ColorStateList.valueOf(color("pressed")), null, GradientDrawable().apply { setColor(Color.WHITE) })
      item.icon?.let {
        addView(icon(it, item.filled, if (item.danger) "danger" else "action"), LinearLayout.LayoutParams(dp(20f), dp(20f)).apply { marginEnd = dp(14f) })
      }
      addView(
        LinearLayout(context).apply {
          orientation = LinearLayout.VERTICAL
          addView(text(item.label, 15f, if (item.selected) 600 else 500, tone, 2))
          item.description?.takeIf { it.isNotEmpty() }?.let { addView(text(it, 13f, 400, "muted", 2)) }
        },
        LinearLayout.LayoutParams(0, -2, 1f),
      )
      if (item.selected) {
        addView(icon("M20 6 9 17l-5-5", false, "action"), LinearLayout.LayoutParams(dp(20f), dp(20f)).apply { marginStart = dp(14f) })
        ViewCompat.setStateDescription(this, "Selecionado")
      }
    }
  }

  private fun text(value: String, size: Float, weight: Int, tone: String, lines: Int) = TextView(context).apply {
    text = value
    textSize = size
    typeface = font(weight)
    includeFontPadding = false
    maxLines = lines
    ellipsize = TextUtils.TruncateAt.END
    setTextColor(color(tone))
  }

  private fun icon(path: String, filled: Boolean, tone: String) = ImageView(context).apply {
    setImageDrawable(PathIcon(path, filled, content.stroke * density, color(tone)))
    importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO
  }
}

/** Ícone de traço do app, desenhado a partir do mesmo texto que o SVG das telas. */
private class PathIcon(path: String, filled: Boolean, width: Float, tint: Int) : Drawable() {
  private val source: Path = PathParser.createPathFromPathData(path)
  private val drawn = Path()
  private val paint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
    color = tint
    style = if (filled) Paint.Style.FILL else Paint.Style.STROKE
    strokeWidth = width
    strokeCap = Paint.Cap.ROUND
    strokeJoin = Paint.Join.ROUND
  }

  override fun draw(canvas: Canvas) {
    source.transform(Matrix().apply { setScale(bounds.width() / 24f, bounds.height() / 24f) }, drawn)
    canvas.drawPath(drawn, paint)
  }

  override fun setAlpha(alpha: Int) { paint.alpha = alpha }
  override fun setColorFilter(filter: ColorFilter?) { paint.colorFilter = filter }
  @Deprecated("Exigido pela classe")
  override fun getOpacity() = PixelFormat.TRANSLUCENT
}
