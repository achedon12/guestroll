# Face models

The two models behind "find my photos" (`src/lib/faces`), from the
[OpenCV Zoo](https://github.com/opencv/opencv_zoo), run by onnxruntime's
WebAssembly build (MIT) inside the server. Nothing is downloaded at run time.

| File | Model | Licence | SHA-256 |
|---|---|---|---|
| `face_detection_yunet_2026may.onnx` | YuNet, face detector (`models/face_detection_yunet`) | MIT, `LICENSE-yunet` | `ebafce4e3c118d6554634be5c27ab333b4c047a9a8c3faf1d7cf93101c22f0f0` |
| `face_recognition_sface_2021dec_int8.onnx` | SFace, face prints, int8 (`models/face_recognition_sface`) | Apache 2.0, `LICENSE-sface` | `2b0e941e6f16cc048c20aee0c8e31f569118f65d702914540f7bfdc14048d78a` |

Both licences allow commercial use and redistribution. Why these two, and the
other options considered: [docs/security.md](../../docs/security.md#find-my-photos).
