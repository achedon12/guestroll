// Runs the face models for lib/faces/engine.ts, in a worker thread: an
// inference takes up to a few hundred milliseconds of CPU, which would
// otherwise stall every request, and ending the worker hands its memory back.
// Plain JavaScript, loaded from disk (never bundled): it only runs a model on
// a tensor and returns the outputs. Everything else stays in engine.ts.
//
// onnxruntime-web's WebAssembly build: the same file on amd64 and arm64, glibc
// or musl (the Docker image is Alpine), no native binary. One thread: the
// worker is one CPU core at most, whatever the machine.
import { readFileSync } from "node:fs";
import { parentPort, workerData } from "node:worker_threads";
import * as ort from "onnxruntime-web/wasm";

ort.env.wasm.numThreads = 1;
ort.env.logLevel = "error";

/** @type {Record<string, Promise<import("onnxruntime-web").InferenceSession>>} */
const sessions = {};

function session(model) {
  const file = workerData.models[model];
  if (!file) throw new Error(`Unknown model ${model}`);
  sessions[model] ??= ort.InferenceSession.create(readFileSync(file), { logSeverityLevel: 3, graphOptimizationLevel: "all" });
  return sessions[model];
}

parentPort.on("message", async ({ id, model, input, dims }) => {
  try {
    const s = await session(model);
    const tensor = new ort.Tensor("float32", input, dims);
    const out = await s.run({ [s.inputNames[0]]: tensor });
    tensor.dispose?.();
    const outputs = {};
    const transfer = [];
    for (const [name, value] of Object.entries(out)) {
      // A copy: the tensor's data may sit in the WebAssembly memory, which can't be transferred.
      const data = new Float32Array(value.data);
      value.dispose?.();
      outputs[name] = data;
      transfer.push(data.buffer);
    }
    parentPort.postMessage({ id, outputs }, transfer);
  } catch (error) {
    parentPort.postMessage({ id, error: error instanceof Error ? error.message : String(error) });
  }
});
