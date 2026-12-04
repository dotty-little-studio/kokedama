// 1ループぶんを1コマずつ描いて MP4（H.264）にする。WebCodecs を使うので Chrome で動く。
import { Output, Mp4OutputFormat, BufferTarget, CanvasSource, QUALITY_HIGH } from 'mediabunny';

export async function recordLoop({ canvas, renderAt, loop, fps = 30, loops = 1, quality = QUALITY_HIGH, background = '#000', onProgress }) {
  // WebGPU のキャンバスから直接コマを取ると失敗する（Windows の Chrome で確認）。
  // 毎コマ、描いた直後（同じタスクの中）に 2D のキャンバスへ写し、そちらをエンコードする。
  const cap = document.createElement('canvas');
  cap.width = canvas.width;
  cap.height = canvas.height;
  const g = cap.getContext('2d');

  const output = new Output({ format: new Mp4OutputFormat({ fastStart: 'in-memory' }), target: new BufferTarget() });
  // 既定のレベルだと 1080px が通らないので、大きさに合わせて H.264 High のレベルを決める（4.0 は 1080p まで、5.1 は 4K まで）
  const fullCodecString = cap.width * cap.height > 1920 * 1088 ? 'avc1.640033' : 'avc1.640028';
  const source = new CanvasSource(cap, { codec: 'avc', fullCodecString, quality });
  output.addVideoTrack(source, { frameRate: fps });
  await output.start();

  const frames = Math.round(loop * loops * fps);
  for (let i = 0; i < frames; i++) {
    const t = i / fps;
    await renderAt(t, () => {
      // 背景が透明なキャンバスは前のコマの上に重なってしまうので、毎回塗ってから写す
      g.fillStyle = background;
      g.fillRect(0, 0, cap.width, cap.height);
      g.drawImage(canvas, 0, 0);
    });
    await source.add(t, 1 / fps);
    onProgress?.(i + 1, frames);
  }
  await output.finalize();
  return output.target.buffer;
}
