import {
  decodeFirestoreFields,
  type FirestoreValue,
  type FirestoreWrite,
  type StructuredQuery,
} from "../../lib/firestore.ts";

export interface MockFirestoreDoc {
  fields: Record<string, FirestoreValue>;
}

export interface LimitedFirestoreFetchOptions {
  projectId: string;
  docs: Map<string, MockFirestoreDoc>;
  maxCalls?: number;
  failCollectionQuery?: string;
  onBeforeCommit?: (writes: FirestoreWrite[]) => void;
  onRunQuery?: (info: { parentRel: string; collectionId: string; query: StructuredQuery }) => void;
}

export interface LimitedFirestoreFetchHandle {
  fetchFn: typeof fetch;
  getCallCount: () => number;
  resetCallCount: () => void;
  getReadDocCount: () => number;
  resetReadDocCount: () => void;
  getReadPaths: () => string[];
  resetReadPaths: () => void;
}

function matchesFilter(data: Record<string, unknown>, where?: StructuredQuery["where"]): boolean {
  if (!where) {
    return true;
  }
  if (where.fieldFilter) {
    const fieldValue = data[where.fieldFilter.field.fieldPath];
    const target = decodeFirestoreFields({ v: where.fieldFilter.value }).v;
    if (where.fieldFilter.op === "EQUAL") {
      return fieldValue === target;
    }
    if (where.fieldFilter.op === "NOT_EQUAL") {
      return fieldValue !== target;
    }
    if (where.fieldFilter.op === "GREATER_THAN_OR_EQUAL") {
      return String(fieldValue ?? "") >= String(target ?? "");
    }
    if (where.fieldFilter.op === "GREATER_THAN") {
      return String(fieldValue ?? "") > String(target ?? "");
    }
    if (where.fieldFilter.op === "LESS_THAN_OR_EQUAL") {
      return String(fieldValue ?? "") <= String(target ?? "");
    }
    if (where.fieldFilter.op === "LESS_THAN") {
      return String(fieldValue ?? "") < String(target ?? "");
    }
    return false;
  }
  if (where.compositeFilter) {
    if (where.compositeFilter.op === "AND") {
      return where.compositeFilter.filters.every((filter) => matchesFilter(data, filter));
    }
    return where.compositeFilter.filters.some((filter) => matchesFilter(data, filter));
  }
  return true;
}

export function createLimitedFirestoreFetch(
  options: LimitedFirestoreFetchOptions,
): LimitedFirestoreFetchHandle {
  const { projectId, docs } = options;
  const maxCalls = options.maxCalls ?? 50;
  const dbRoot = `projects/${projectId}/databases/(default)/documents`;
  const dbPrefix = `${dbRoot}/`;

  let callCount = 0;
  let readDocCount = 0;
  const readPaths: string[] = [];

  const fetchFn: typeof fetch = async (input, init) => {
    callCount += 1;
    if (callCount > maxCalls) {
      throw new Error("Too many subrequests.");
    }

    const url = new URL(
      typeof input === "string" ? input : input instanceof URL ? input.href : input.url,
    );
    const method = init?.method ?? "GET";

    if (url.hostname === "oauth2.googleapis.com") {
      return new Response(
        JSON.stringify({ access_token: "mock-google-access-token", expires_in: 3600 }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }

    if (url.hostname === "firestore.googleapis.com") {
      const decodedPath = decodeURIComponent(url.pathname.replace(/^\/v1\//, ""));

      if (decodedPath.endsWith(":beginTransaction")) {
        return new Response(JSON.stringify({ transaction: `tx-${callCount}` }), { status: 200 });
      }

      if (decodedPath.endsWith(":rollback")) {
        return new Response("{}", { status: 200 });
      }

      if (decodedPath.endsWith(":commit")) {
        const body = JSON.parse(String(init?.body ?? "{}")) as { writes?: FirestoreWrite[] };
        const writes = body.writes ?? [];
        options.onBeforeCommit?.(writes);

        for (const write of writes) {
          const targetName = write.update?.name ?? write.delete ?? "";
          if (!targetName) {
            continue;
          }
          const relPath = targetName.slice(dbPrefix.length);
          const exists = docs.has(relPath);
          if (write.currentDocument?.exists === false && exists) {
            return new Response(
              JSON.stringify({
                error: {
                  code: 409,
                  status: "ALREADY_EXISTS",
                  message: `Document already exists: ${relPath}`,
                },
              }),
              { status: 409, headers: { "Content-Type": "application/json" } },
            );
          }
          if (write.currentDocument?.exists === true && !exists) {
            return new Response(
              JSON.stringify({
                error: {
                  code: 409,
                  status: "FAILED_PRECONDITION",
                  message: `Document does not exist: ${relPath}`,
                },
              }),
              { status: 409, headers: { "Content-Type": "application/json" } },
            );
          }
        }

        for (const write of writes) {
          if (write.delete) {
            docs.delete(write.delete.slice(dbPrefix.length));
          } else if (write.update) {
            const relPath = write.update.name.slice(dbPrefix.length);
            if (write.updateMask?.fieldPaths?.length) {
              const existing = docs.get(relPath);
              const merged = { ...(existing?.fields ?? {}) };
              for (const fieldPath of write.updateMask.fieldPaths) {
                if (fieldPath in write.update.fields) {
                  merged[fieldPath] = write.update.fields[fieldPath] as FirestoreValue;
                }
              }
              docs.set(relPath, { fields: merged });
            } else {
              docs.set(relPath, { fields: write.update.fields });
            }
          }
        }
        return new Response("{}", { status: 200 });
      }

      if (decodedPath.endsWith(":batchGet")) {
        const body = JSON.parse(String(init?.body ?? "{}")) as { documents?: string[] };
        const names = body.documents ?? [];
        const results: Array<
          | { found: { name: string; fields: Record<string, FirestoreValue> }; readTime: string }
          | { missing: string; readTime: string }
        > = [];
        const readTime = new Date().toISOString();
        for (const fullName of names) {
          const relPath = fullName.startsWith(dbPrefix)
            ? fullName.slice(dbPrefix.length)
            : fullName;
          readDocCount += 1;
          readPaths.push(relPath);
          const existing = docs.get(relPath);
          if (existing) {
            results.push({
              found: { name: `${dbPrefix}${relPath}`, fields: existing.fields },
              readTime,
            });
          } else {
            results.push({ missing: `${dbPrefix}${relPath}`, readTime });
          }
        }
        return new Response(JSON.stringify(results), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }

      if (decodedPath.endsWith(":runQuery")) {
        const targetWithoutSuffix = decodedPath.slice(0, -":runQuery".length);
        const parentRel =
          targetWithoutSuffix === dbRoot
            ? ""
            : targetWithoutSuffix.startsWith(dbPrefix)
              ? targetWithoutSuffix.slice(dbPrefix.length)
              : "";
        const { structuredQuery } = JSON.parse(String(init?.body ?? "{}")) as {
          structuredQuery: StructuredQuery;
        };
        const collectionId = structuredQuery.from[0]?.collectionId ?? "";
        const allDescendants = Boolean(structuredQuery.from[0]?.allDescendants);
        options.onRunQuery?.({ parentRel, collectionId, query: structuredQuery });

        if (options.failCollectionQuery && collectionId === options.failCollectionQuery) {
          return new Response(
            JSON.stringify({
              error: {
                code: 500,
                status: "INTERNAL",
                message: `Injected failure for collection ${collectionId}`,
              },
            }),
            { status: 500, headers: { "Content-Type": "application/json" } },
          );
        }

        const prefix = parentRel ? `${parentRel}/${collectionId}/` : `${collectionId}/`;
        const results: Array<{
          document: { name: string; fields: Record<string, FirestoreValue> };
        }> = [];
        for (const [docPath, doc] of docs.entries()) {
          if (allDescendants) {
            const segments = docPath.split("/");
            if (segments.length < 2 || segments[segments.length - 2] !== collectionId) {
              continue;
            }
          } else {
            if (!docPath.startsWith(prefix) || docPath.slice(prefix.length).includes("/")) {
              continue;
            }
          }
          const decoded = decodeFirestoreFields(doc.fields);
          if (matchesFilter(decoded, structuredQuery.where)) {
            readDocCount += 1;
            readPaths.push(docPath);
            results.push({
              document: { name: `${dbPrefix}${docPath}`, fields: doc.fields },
            });
          }
        }
        if (results.length === 0) {
          return new Response(JSON.stringify([{ readTime: new Date().toISOString() }]), {
            status: 200,
          });
        }
        return new Response(JSON.stringify(results), { status: 200 });
      }

      const relPath = decodedPath.slice(dbPrefix.length);
      if (method === "GET") {
        readDocCount += 1;
        readPaths.push(relPath);
        const existing = docs.get(relPath);
        if (!existing) {
          return new Response(JSON.stringify({ error: { status: "NOT_FOUND" } }), {
            status: 404,
          });
        }
        return new Response(
          JSON.stringify({ name: `${dbPrefix}${relPath}`, fields: existing.fields }),
          { status: 200 },
        );
      }
      if (method === "PATCH") {
        const body = JSON.parse(String(init?.body ?? "{}")) as {
          fields?: Record<string, FirestoreValue>;
        };
        docs.set(relPath, { fields: body.fields ?? {} });
        return new Response(JSON.stringify({ name: `${dbPrefix}${relPath}` }), { status: 200 });
      }
      if (method === "DELETE") {
        docs.delete(relPath);
        return new Response("{}", { status: 200 });
      }
    }

    return new Response("Not mocked", { status: 404 });
  };

  return {
    fetchFn,
    getCallCount: () => callCount,
    resetCallCount: () => {
      callCount = 0;
    },
    getReadDocCount: () => readDocCount,
    resetReadDocCount: () => {
      readDocCount = 0;
    },
    getReadPaths: () => [...readPaths],
    resetReadPaths: () => {
      readPaths.length = 0;
    },
  };
}
