// 仅保留 LSTM 识别核心（中文识别本就走 LSTM），不含 Legacy 模型。
// 浏览器实际加载路径由 tesseract.js 的 getCore 按 SIMD 支持情况决定：
//   支持 SIMD → tesseract-core-simd-lstm.wasm.js
//   不支持    → tesseract-core-lstm.wasm.js
module.exports = require('./tesseract-core-lstm');
