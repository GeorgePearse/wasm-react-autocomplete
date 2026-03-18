declare module "../pkg/wasm_react_autocomplete.js" {
  export class Predictor {
    constructor();
    clear(): void;
    train(corpus: string): void;
    suggest(prefix: string, context: string, limit: number): unknown;
  }
}
