declare module "mammoth/mammoth.browser" {
  interface Result {
    value: string;
    messages: { type: string; message: string }[];
  }
  export function convertToHtml(input: { arrayBuffer: ArrayBuffer }, options?: { ignoreEmptyParagraphs?: boolean }): Promise<Result>;
  const mammoth: { convertToHtml: typeof convertToHtml };
  export default mammoth;
}
