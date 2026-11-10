import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { IdCapture } from './IdCapture';

afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.useRealTimers(); });

it('detecta o documento continuamente e só envia cada lado depois de pressionar Tirar foto', async () => {
  vi.useFakeTimers();
  const stop = vi.fn(), upload = vi.fn().mockResolvedValue({}), done = vi.fn();
  vi.stubGlobal('navigator', { mediaDevices: { getUserMedia: vi.fn().mockResolvedValue({ getTracks: () => [{ stop }] }) } });
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue();
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue({ x: 0, y: 0, top: 0, left: 0, bottom: 400, right: 640, width: 640, height: 400, toJSON() {} });
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => ({
    drawImage: vi.fn(),
    getImageData: (_x: number, _y: number, w: number, h: number) => {
      const data = new Uint8ClampedArray(w * h * 4);
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        const index = (y * w + x) * 4, gray = (Math.floor(x / 2) + Math.floor(y / 2)) % 2 ? 90 : 180;
        data[index] = data[index + 1] = data[index + 2] = gray;
        data[index + 3] = 255;
      }
      return { data };
    },
  }) as unknown as CanvasRenderingContext2D);
  vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockReturnValue('data:image/jpeg;base64,dGVzdA==');
  const view = render(<IdCapture sides={['FRONT', 'BACK']} onUpload={upload} onDone={done} onClose={vi.fn()} />);
  const video = document.querySelector('video')!;
  Object.defineProperties(video, { videoWidth: { value: 640 }, videoHeight: { value: 400 } });
  await act(async () => {});
  await act(async () => { vi.advanceTimersByTime(3000); });
  expect(screen.getByText('Documento detectado. Toque no botão para tirar a foto.')).toBeTruthy();
  expect(upload).not.toHaveBeenCalled();
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Tirar foto' })); });
  expect(upload).toHaveBeenCalledExactlyOnceWith('FRONT', 'data:image/jpeg;base64,dGVzdA==');
  await act(async () => { vi.advanceTimersByTime(1200); });
  await act(async () => { vi.advanceTimersByTime(3000); });
  expect(screen.getByRole('dialog', { name: 'Fotografar verso do documento' })).toBeTruthy();
  expect(upload).toHaveBeenCalledTimes(1);
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Tirar foto' })); });
  expect(upload).toHaveBeenLastCalledWith('BACK', 'data:image/jpeg;base64,dGVzdA==');
  await act(async () => { vi.advanceTimersByTime(1200); });
  expect(done).toHaveBeenCalledOnce();
  view.unmount();
  expect(stop).toHaveBeenCalledOnce();
});
