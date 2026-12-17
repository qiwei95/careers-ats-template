// Shared Hono types for the route files.
import type { Context } from "hono";
import type { z } from "zod";
import type { Env, Vars } from "./types";

export type App = { Bindings: Env; Variables: Vars };
export type C = Context<App>;
export type BodyFn = <T extends z.ZodTypeAny>(c: C, schema: T) => Promise<z.infer<T>>;
