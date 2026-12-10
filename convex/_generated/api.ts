/**
 * Temporary stand-in for Convex codegen output. `npx convex dev` regenerates
 * this directory with fully typed references; until then function references
 * are plain strings, which Convex accepts at runtime.
 */
type Ref = string;

function makeProxy(path: string[] = []): any {
  return new Proxy(
    {},
    {
      get(_target, prop: string) {
        if (prop === 'internal' || prop === 'components' || typeof prop === 'symbol') {
          return makeProxy([...path, '#internal']);
        }
        if (path.length > 0 && path[0] === '#internal') {
          return makeProxy([...path, prop]);
        }
        if (path.length === 0) return makeProxy([prop]);
        if (path.length === 1) return `${path[0]}:${prop}` as Ref;
        return `${path[0]}:${path[1]}`;
      },
    },
  );
}

export const api = makeProxy();
export const internal = makeProxy(['#internal']);
/** Replaced by typed component APIs when `npx convex dev` regenerates. */
export const components: any = makeProxy();
