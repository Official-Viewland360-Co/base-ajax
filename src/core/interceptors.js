// Request, response and error interceptor stacks.

function createInterceptorStack() {
  const handlers = [];
  return Object.freeze({
    use(fn) {
      if (typeof fn !== "function")
        throw new TypeError("Interceptor must be a function");
      handlers.push(fn);
      return handlers.length - 1;
    },
    eject(id) {
      if (handlers[id]) handlers[id] = null;
    },
    clear() {
      handlers.length = 0;
    },
    list() {
      return handlers.filter(Boolean);
    },
  });
}

export { createInterceptorStack };
