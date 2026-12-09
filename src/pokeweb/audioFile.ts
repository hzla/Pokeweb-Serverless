/** Web Audio decodes and resamples the file to the supplied context's rate. */
export async function decodeAudioBuffer(file: File, context: BaseAudioContext): Promise<AudioBuffer> {
  try {
    const decoded = await context.decodeAudioData(await file.arrayBuffer());
    if (decoded.length === 0 || decoded.numberOfChannels === 0) throw new Error("The imported audio is empty.");
    return decoded;
  } catch (error) {
    throw new Error(`Could not decode ${file.name}: ${error instanceof Error ? error.message : String(error)}`);
  }
}
