// The nudity model, in its own thread (started by lib/moderation/nudity.ts):
// inference never holds the server's event loop, and ending the thread gives
// its memory back. Plain CommonJS, outside the Next.js bundle: the build ships
// it and its packages as files (outputFileTracingIncludes in next.config.ts).
// Everything it reads is on disk; nothing is fetched.
const { parentPort, workerData } = require("node:worker_threads");
const fs = require("node:fs");
const path = require("node:path");
const tf = require("@tensorflow/tfjs-core");
const { loadLayersModel } = require("@tensorflow/tfjs-layers");
const wasm = require("@tensorflow/tfjs-backend-wasm");

const SIZE = 224;
// The model's outputs, in order.
const CLASSES = ["drawing", "hentai", "neutral", "porn", "sexy"];

async function load() {
  wasm.setWasmPaths(path.join(path.dirname(require.resolve("@tensorflow/tfjs-backend-wasm/package.json")), "dist") + path.sep);
  await tf.setBackend("wasm");
  await tf.ready();
  const dir = workerData.modelDir;
  const json = JSON.parse(fs.readFileSync(path.join(dir, "model.json"), "utf8"));
  const weights = fs.readFileSync(path.join(dir, "weights.bin"));
  return loadLayersModel(
    tf.io.fromMemory({
      modelTopology: json.modelTopology,
      weightSpecs: json.weightsManifest.flatMap((group) => group.weights),
      weightData: weights.buffer.slice(weights.byteOffset, weights.byteOffset + weights.byteLength),
    }),
  );
}

const ready = load();

parentPort.on("message", async ({ id, pixels }) => {
  try {
    const model = await ready;
    // RGB bytes, SIZE × SIZE, scaled to 0–1 as the model was trained.
    const input = new Float32Array(pixels.length);
    for (let i = 0; i < pixels.length; i++) input[i] = pixels[i] / 255;
    const scores = tf.tidy(() => model.predict(tf.tensor4d(input, [1, SIZE, SIZE, 3])).dataSync());
    parentPort.postMessage({ id, scores: Object.fromEntries(CLASSES.map((c, i) => [c, scores[i]])) });
  } catch (error) {
    parentPort.postMessage({ id, error: error instanceof Error ? error.message : String(error) });
  }
});
