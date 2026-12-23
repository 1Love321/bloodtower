// In a local ArtDesign server, keep pin changes and ordinary editor writes
// outside the interval between checking a brief revision and writing its history.
const state = globalThis as typeof globalThis & { artdesignWrites?: Promise<void> };
export async function serialize<T>(job: () => Promise<T>): Promise<T> {
  const previous = state.artdesignWrites;
  let release!: () => void;
  state.artdesignWrites = new Promise<void>((resolve) => {
    release = resolve;
  });
  await previous;
  try {
    return await job();
  } finally {
    release();
  }
}
