import type { MotionGraphic } from "@contracts/motion-graphics";
type PhotoLoader = (assetId: string, signal: AbortSignal) => Promise<Blob>;
const loadLibraryPhoto: PhotoLoader = async (assetId, signal) => {
  const api = await import("./platform-api");
  const scope = await api.captureUploadRequestScope();
  return api.platformApi.downloadAssetBlob(assetId, signal, { scope });
};
export interface NativeGraphicFrame {
  width: number;
  height: number;
  pixels: Uint8ClampedArray;
}
/** An owned worker, with serialized rendering, cancellation and a deadline.
 * No code, expressions, paths or arbitrary projects are accepted from a user. */
export class NativeGraphicRenderer {
  private worker: Worker;
  private photo?: { assetId: string; bytes: Promise<Blob> };
  private mediaRequest = new AbortController();
  private readonly loadPhoto: PhotoLoader;
  private next = 0;
  private closed = false;
  private pending = new Map<
    number,
    {
      resolve: (frame: NativeGraphicFrame) => void;
      reject: (error: Error) => void;
      timer: ReturnType<typeof setTimeout>;
    }
  >();
  constructor(loadPhoto: PhotoLoader = loadLibraryPhoto) {
    this.loadPhoto = loadPhoto;
    this.worker = new Worker(
      new URL("./native-graphic-worker.ts", import.meta.url),
      { type: "module" }
    );
    this.worker.onmessage = ({ data }) => {
      const task = this.pending.get(data.id);
      if (!task) return;
      clearTimeout(task.timer);
      if (data.phase === "rendering") {
        // Loading the compositor, fonts and source graph has its own deadline.
        // Give the first painted frame the same budget as every later frame.
        task.timer = setTimeout(() => this.close(new Error(
          "The motion frame took too long. Try a smaller export size."
        )), 45_000);
        return;
      }
      this.pending.delete(data.id);
      if (data.error) task.reject(new Error(data.error));
      else task.resolve(data);
    };
    this.worker.onerror = () =>
      this.close(new Error("The motion renderer stopped. Try again."));
  }
  render(
    graphic: MotionGraphic,
    elapsed: number,
    duration: number,
    width: number,
    height: number
  ): Promise<NativeGraphicFrame> {
    if (this.closed)
      return Promise.reject(new Error("The motion renderer is closed"));
    if (this.pending.size >= 4)
      return Promise.reject(new Error("The motion renderer is busy"));
    const id = ++this.next;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(
        () =>
          this.close(
            new Error(
              "The motion renderer could not prepare the animation in time. Retry the export."
            )
          ),
        120_000
      );
      this.pending.set(id, { resolve, reject, timer });
      const message = {
        id,
        graphic,
        elapsed,
        duration,
        width,
        height,
      };
      const assetId = graphic.native?.photoAssetId;
      if (!assetId) {
        this.worker.postMessage(message);
        return;
      }
      if (this.photo?.assetId !== assetId) {
        const bytes = this.loadPhoto(assetId, this.mediaRequest.signal);
        this.photo = { assetId, bytes };
      }
      this.photo.bytes.then(portrait => {
        if (!this.closed) this.worker.postMessage({ ...message, portrait });
      }).catch(error => {
        if (this.photo?.assetId === assetId) this.photo = undefined;
        const task = this.pending.get(id);
        if (!task) return;
        clearTimeout(task.timer);
        this.pending.delete(id);
        task.reject(error instanceof Error ? error : new Error("The portrait could not load."));
      });
    });
  }
  close(
    error: Error = new DOMException(
      "Animation rendering cancelled",
      "AbortError"
    )
  ) {
    if (this.closed) return;
    this.closed = true;
    this.mediaRequest.abort();
    this.photo = undefined;
    this.worker.terminate();
    for (const task of this.pending.values()) {
      clearTimeout(task.timer);
      task.reject(error);
    }
    this.pending.clear();
  }
}
