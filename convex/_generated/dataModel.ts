/**
 * Temporary stand-in for Convex codegen output (`npx convex dev` replaces it
 * with typed table accessors).
 */
export type DocumentByName<T> = T extends string ? any : never;
export type DataModel = any;
export type TableNames = string;
