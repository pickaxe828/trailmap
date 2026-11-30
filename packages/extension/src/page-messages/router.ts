import type { z } from 'zod';

export type ExtensionPage = `${string}.html`;

export type PageRequest<S extends z.ZodType> = {
  type: string;
  schema: S;
  pages: readonly (ExtensionPage | { exact: ExtensionPage })[];
  /** Some extension views (notably the side panel) have no reported frame. Never admit a reported child frame. */
  allowMissingFrame?: boolean;
  authorize?: (input: z.output<S>, page: ExtensionPage) => boolean;
};

export function definePageRequest<S extends z.ZodType>(request: PageRequest<S>): PageRequest<S> {
  return request;
}

type Sender = Pick<chrome.runtime.MessageSender, 'id' | 'frameId' | 'url'>;
type Receive = (input: unknown, sender: Sender, reply: (result: unknown) => void) => true | undefined;
type Runtime = { id: string; getURL(path: string): string };

/** Synchronous registration and listener return; readiness delays only an admitted handler. */
export function createPageRouter(runtime: Runtime) {
  const routes = new Map<string, Receive>();
  return { register, receive };

  function receive(input: unknown, sender: Sender, reply: (result: unknown) => void) {
    const type = typeof input === 'string' ? input :
      input && typeof input === 'object' && 'type' in input ? input.type : undefined;
    if (typeof type === 'string') return routes.get(type)?.(input, sender, reply);
  }

  function register<S extends z.ZodType, Reply>(request: PageRequest<S>, handler: {
    handle(input: z.output<S>): Reply | Promise<Reply>;
    onError(error: unknown): Reply;
    ready?: () => Promise<unknown>;
    invalid?: () => Reply;
    forbidden?: (input: z.output<S>) => Reply;
  }) {
    if (routes.has(request.type)) throw new Error(`Duplicate extension-page route: ${request.type}`);
    const pages = request.pages.map((entry) => {
      const page = typeof entry === 'string' ? entry : entry.exact;
      return { page, url: runtime.getURL(`/${page}`), exact: typeof entry !== 'string' };
    });
    routes.set(request.type, (input, sender, reply) => {
      if (sender.id !== runtime.id || !sender.url ||
          !(sender.frameId === 0 || (request.allowMissingFrame && sender.frameId === undefined))) return;
      const url = sender.url;
      const base = url.split(/[?#]/, 1)[0];
      const allowed = pages.find((entry) => entry.url === (entry.exact ? url : base));
      if (!allowed) return;

      const parsed = request.schema.safeParse(input);
      if (!parsed.success) {
        if (handler.invalid) reply(handler.invalid());
        return;
      }
      const data = parsed.data;
      if (request.authorize && !request.authorize(data, allowed.page)) {
        if (handler.forbidden) reply(handler.forbidden(data));
        return;
      }
      async function run() {
        try {
          if (handler.ready) await handler.ready();
          return await handler.handle(data);
        } catch (error) {
          return handler.onError(error);
        }
      }
      void run().then(reply);
      return true;
    });
  }
}

export type PageRouter = Pick<ReturnType<typeof createPageRouter>, 'register'>;
