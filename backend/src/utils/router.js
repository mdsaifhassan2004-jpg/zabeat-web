export class Router {
  constructor() {
    this.routes = [];
  }

  add(method, pattern, ...handlers) {
    const paramNames = [];
    const regexStr = pattern
      .replace(/\/+/g, '/')
      .replace(/:([a-zA-Z0-9_]+)/g, (_, name) => {
        paramNames.push(name);
        return '([^/]+)';
      });
    const regex = new RegExp(`^${regexStr}/?$`);
    this.routes.push({
      method: method.toUpperCase(),
      pattern,
      regex,
      paramNames,
      handlers,
    });
  }

  get(pattern, ...handlers) { this.add('GET', pattern, ...handlers); }
  post(pattern, ...handlers) { this.add('POST', pattern, ...handlers); }
  put(pattern, ...handlers) { this.add('PUT', pattern, ...handlers); }
  patch(pattern, ...handlers) { this.add('PATCH', pattern, ...handlers); }
  delete(pattern, ...handlers) { this.add('DELETE', pattern, ...handlers); }

  match(method, pathname) {
    const upper = method.toUpperCase();
    for (const route of this.routes) {
      if (route.method !== upper) continue;
      const m = route.regex.exec(pathname);
      if (!m) continue;
      const params = {};
      for (let i = 0; i < route.paramNames.length; i++) {
        try {
          params[route.paramNames[i]] = decodeURIComponent(m[i + 1]);
        } catch {
          return null;
        }
      }
      return { handlers: route.handlers, params, pattern: route.pattern };
    }
    return null;
  }
}
