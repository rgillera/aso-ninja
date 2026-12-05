// Stand-in for next/cache in the worker bundle (see worker/build.mjs).
// libs/store/appstore.ts and googleplay.ts wrap fetches in unstable_cache for
// Vercel; outside Next there's no data cache, so it just calls through.
export function unstable_cache<A extends unknown[], R>(fn: (...args: A) => Promise<R>): (...args: A) => Promise<R> {
  return fn;
}

export function revalidateTag(): void {}
export function revalidatePath(): void {}
