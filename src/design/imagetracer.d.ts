declare module 'imagetracerjs' {
  const tracer: { imagedataToTracedata(data: ImageData, options: Record<string, unknown>): unknown };
  export default tracer;
}
