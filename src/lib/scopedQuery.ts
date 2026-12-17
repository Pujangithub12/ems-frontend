/**
 * Drop-in replacements for react-query's useQuery / useMutation that follow the EMS Workspace's procurement scope
 * (see features/procurement/portal/orgScope.tsx). Everything else is re-exported unchanged.
 *
 *  - No scope (any normal organization): identical to react-query.
 *  - "single" scope: requests go to that organization (inOrganization), and cache keys already point at it because
 *    useOrganizationId() returns it.
 *  - "all" scope (the portal's combined pages): a query runs once per organization and the results are merged; every
 *    row gets `_org` ({ id, name, role }). A mutation goes to the organization of the enclosing inOrganization() call
 *    at the moment mutate/mutateAsync is called — so for a row, call `inOrganization(row._org.id, () => m.mutate(...))`.
 *    After any change in the portal every organization-scoped query is refreshed.
 */
import { useContext, useMemo } from "react";
import {
  useMutation as rqUseMutation,
  useQueries,
  useQuery as rqUseQuery,
  useQueryClient,
  type DefaultError,
  type QueryClient,
  type QueryKey,
  type UseMutationOptions,
  type UseMutationResult,
  type UseQueryOptions,
  type UseQueryResult,
} from "@tanstack/react-query";
import { currentScopedOrganizationId, inOrganization } from "../api/axios";
import { OrgScopeContext, type ScopeOrg } from "../features/procurement/portal/orgScope";

export * from "@tanstack/react-query";

/* eslint-disable @typescript-eslint/no-explicit-any */

function swapKey(key: QueryKey, portalId: number, orgId: number): QueryKey {
  if (key[0] === "ws" && key[1] === portalId) return ["ws", orgId, ...key.slice(2)];
  return [...key, "__org", orgId];
}

const isPlainObject = (v: unknown): v is Record<string, any> => !!v && typeof v === "object" && !Array.isArray(v) && Object.getPrototypeOf(v) === Object.prototype;

const tagRows = (rows: any[], org: ScopeOrg) => rows.map((r) => (isPlainObject(r) ? { ...r, _org: org } : r));

/** Tags one organization's response: rows of top-level arrays (and arrays one level inside an object) get `_org`. */
function tagData(data: any, org: ScopeOrg): any {
  if (Array.isArray(data)) return tagRows(data, org);
  if (isPlainObject(data)) {
    const out: Record<string, any> = {};
    for (const [k, v] of Object.entries(data)) out[k] = Array.isArray(v) ? tagRows(v, org) : v;
    return out;
  }
  return data;
}

/** Merges two organizations' responses: arrays are joined, numbers added, booleans OR-ed, objects merged key by key. */
function mergeData(a: any, b: any): any {
  if (a === undefined) return b;
  if (b === undefined) return a;
  if (Array.isArray(a) && Array.isArray(b)) return [...a, ...b];
  if (typeof a === "number" && typeof b === "number") return a + b;
  if (typeof a === "boolean" && typeof b === "boolean") return a || b;
  if (isPlainObject(a) && isPlainObject(b)) {
    const out: Record<string, any> = { ...a };
    for (const [k, v] of Object.entries(b)) out[k] = mergeData(a[k], v);
    return out;
  }
  return a ?? b;
}

export function useQuery<
  TQueryFnData = unknown,
  TError = DefaultError,
  TData = TQueryFnData,
  TQueryKey extends QueryKey = QueryKey,
>(options: UseQueryOptions<TQueryFnData, TError, TData, TQueryKey>, queryClient?: QueryClient): UseQueryResult<TData, TError>;
export function useQuery(options: any, queryClient?: any): any {
  const scope = useContext(OrgScopeContext);
  const all = scope?.mode === "all" ? scope : null;
  const singleId = scope?.mode === "single" ? scope.org.id : null;
  const queryFn = options.queryFn;

  const base = rqUseQuery(
    all
      ? { ...options, queryKey: [...options.queryKey, "__portal_unused"], enabled: false }
      : singleId != null && queryFn
        ? { ...options, queryFn: (ctx: any) => inOrganization(singleId, () => queryFn(ctx)) }
        : options,
    queryClient,
  );

  const fan = useQueries(
    {
      queries: all
        ? all.orgs.map((org) => ({
            ...options,
            queryKey: swapKey(options.queryKey, all.portalId, org.id),
            queryFn: queryFn ? (ctx: any) => inOrganization(org.id, () => queryFn(ctx)) : undefined,
          }))
        : [],
    },
    queryClient,
  );

  const stamp = fan.map((q) => `${q.dataUpdatedAt}:${q.status}`).join("|");
  const merged = useMemo(() => {
    if (!all) return undefined;
    let data: any = undefined;
    let byOrg: { org: ScopeOrg; data: any }[] = [];
    fan.forEach((q, i) => {
      if (q.data === undefined) return;
      const org = all.orgs[i];
      byOrg = [...byOrg, { org, data: q.data }];
      data = mergeData(data, tagData(q.data, org));
    });
    if (data === undefined && fan.length > 0 && fan.every((q) => q.isSuccess)) data = [];
    if (isPlainObject(data)) data = { ...data, _byOrg: byOrg };
    return data;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [all, stamp]);

  if (!all) return base;

  const none = fan.length === 0;
  const isError = !none && fan.every((q) => q.isError);
  const isPending = !none && fan.some((q) => q.isPending) && merged === undefined;
  return {
    ...base,
    data: none ? (options.initialData ?? []) : merged,
    error: fan.find((q) => q.error)?.error ?? null,
    isError,
    isPending,
    isLoading: isPending && fan.some((q) => q.isFetching),
    isFetching: fan.some((q) => q.isFetching),
    isRefetching: fan.some((q) => q.isRefetching),
    isSuccess: none || fan.some((q) => q.isSuccess),
    status: isError ? "error" : isPending ? "pending" : "success",
    dataUpdatedAt: Math.max(0, ...fan.map((q) => q.dataUpdatedAt)),
    refetch: async () => {
      await Promise.all(fan.map((q) => q.refetch()));
      return { data: merged };
    },
  };
}

type Wrapped = { __v: unknown; __org: number | null };

export function useMutation<TData = unknown, TError = DefaultError, TVariables = void, TContext = unknown>(
  options: UseMutationOptions<TData, TError, TVariables, TContext>,
  queryClient?: QueryClient,
): UseMutationResult<TData, TError, TVariables, TContext>;
export function useMutation(options: any, queryClient?: any): any {
  const scope = useContext(OrgScopeContext);
  const client = useQueryClient(queryClient);
  const fallbackOrg = scope?.mode === "single" ? scope.org.id : null;
  const inPortal = !!scope;

  const unwrap = (fn: any, varsIndex: number) =>
    fn &&
    ((...args: any[]) => {
      const copy = [...args];
      copy[varsIndex] = (copy[varsIndex] as Wrapped | undefined)?.__v;
      return fn(...copy);
    });

  const m = rqUseMutation(
    {
      ...options,
      mutationFn: options.mutationFn && ((w: Wrapped) => inOrganization(w.__org, () => options.mutationFn(w.__v))),
      onMutate: unwrap(options.onMutate, 0),
      onError: unwrap(options.onError, 1),
      onSettled: unwrap(options.onSettled, 2),
      onSuccess: (...args: any[]) => {
        const result = unwrap(options.onSuccess, 1)?.(...args);
        // The portal's combined lists are cached per organization: refresh them all after any change.
        if (inPortal) void client.invalidateQueries({ predicate: (q) => q.queryKey[0] === "ws" });
        return result;
      },
    },
    queryClient,
  );

  const pack = (v: unknown): Wrapped => ({ __v: v, __org: currentScopedOrganizationId() ?? fallbackOrg });
  const callOpts = (o: any) =>
    o && {
      ...o,
      onSuccess: unwrap(o.onSuccess, 1),
      onError: unwrap(o.onError, 1),
      onSettled: unwrap(o.onSettled, 2),
    };
  return {
    ...m,
    variables: (m.variables as Wrapped | undefined)?.__v,
    mutate: (v: unknown, o?: any) => m.mutate(pack(v), callOpts(o)),
    mutateAsync: (v: unknown, o?: any) => m.mutateAsync(pack(v), callOpts(o)),
  };
}
