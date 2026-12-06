import { TestEnvironment } from "jest-environment-node";

type Args = ConstructorParameters<typeof TestEnvironment>;

/**
 * Jest runs each test file in its own V8 realm, with its own typed-array
 * constructors. onnxruntime-node's native binding returns *host-realm* arrays,
 * so its `data instanceof Float32Array` checks fail inside Jest ("A float32
 * tensor's data must be type of function Float32Array()"). Plain Node (prod)
 * has one realm and is unaffected. Share the host's constructors with the test
 * realm. Opt in per file with a `@jest-environment ./test/onnx-environment.ts` docblock.
 */
const TYPED_ARRAYS = [
  "Float32Array", "Float64Array", "Int8Array", "Int16Array", "Int32Array",
  "Uint8Array", "Uint8ClampedArray", "Uint16Array", "Uint32Array",
  "BigInt64Array", "BigUint64Array",
] as const;

export default class OnnxEnvironment extends TestEnvironment {
  constructor(config: Args[0], context: Args[1]) {
    super(config, context);
    for (const name of TYPED_ARRAYS) this.global[name] = globalThis[name] as never;
  }
}
