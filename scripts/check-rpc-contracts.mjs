#!/usr/bin/env node
/**
 * Checks that every Supabase `.rpc(...)` call in `lib/` and `app/` matches a live `api.*`
 * PostgreSQL function signature (existence, parameter names, and required defaults).
 *
 * Uses the TypeScript parser (`typescript` devDependency) with intra-procedural wrapper tracking so
 * helper layers like `call(...)`, `callFor(...)`, `issue(...)`, `readPage(...)`, `readJson(...)`,
 * and `readDays(...)` are checked at their real call sites without running 20 slow domain HTTP suites.
 */

import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import ts from "typescript";

const CONTAINER = process.env.SUPABASE_DB_CONTAINER ?? "supabase_db_free-oms-app";
const DB_URL =
  process.env.SUPABASE_DB_URL ?? "postgresql://postgres:postgres@127.0.0.1:54322/postgres";

const PG_PROC_SQL = `
SELECT COALESCE(json_agg(row_to_json(t)), '[]'::json)
FROM (
  SELECT p.proname,
         COALESCE(p.proargnames, '{}'::text[]) AS arg_names,
         p.pronargs,
         p.pronargdefaults,
         COALESCE(p.proargmodes::text[], '{}'::text[]) AS arg_modes
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'api'
  ORDER BY p.proname, p.oid
) t;
`;

function collectSourceFiles(dir, out = []) {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    const info = statSync(full);
    if (info.isDirectory()) {
      collectSourceFiles(full, out);
    } else if ((entry.endsWith(".ts") || entry.endsWith(".tsx")) && !entry.endsWith(".d.ts")) {
      out.push(full);
    }
  }
  return out;
}

function unwrap(expr) {
  let current = expr;
  while (
    current &&
    (ts.isAsExpression(current) ||
      ts.isSatisfiesExpression(current) ||
      ts.isTypeAssertionExpression(current) ||
      ts.isParenthesizedExpression(current) ||
      ts.isNonNullExpression(current))
  ) {
    current = current.expression;
  }
  return current;
}

function stringLiteralValue(expr) {
  const unwrapped = unwrap(expr);
  if (!unwrapped) return null;
  if (ts.isStringLiteral(unwrapped) || ts.isNoSubstitutionTemplateLiteral(unwrapped)) {
    return unwrapped.text;
  }
  return null;
}

function extractObjectLiteralKeys(expr) {
  const unwrapped = unwrap(expr);
  if (!unwrapped) return { keys: [] };
  if (!ts.isObjectLiteralExpression(unwrapped)) return null;

  const keys = [];
  for (const prop of unwrapped.properties) {
    if (ts.isPropertyAssignment(prop)) {
      if (ts.isIdentifier(prop.name) || ts.isStringLiteral(prop.name) || ts.isNumericLiteral(prop.name)) {
        keys.push(prop.name.text);
      } else {
        return null;
      }
    } else if (ts.isShorthandPropertyAssignment(prop)) {
      keys.push(prop.name.text);
    } else {
      // SpreadAssignment (`...input`) or computed key cannot be verified safely.
      return null;
    }
  }
  return { keys };
}

function lineOf(sourceFile, node) {
  return sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile)).line + 1;
}

function namedFunctionsInFile(sourceFile) {
  const fns = [];
  function visit(node) {
    if (ts.isFunctionDeclaration(node) && node.name && node.body) {
      fns.push({ name: node.name.text, fn: node });
    } else if (
      ts.isVariableDeclaration(node) &&
      ts.isIdentifier(node.name) &&
      node.initializer &&
      (ts.isArrowFunction(node.initializer) || ts.isFunctionExpression(node.initializer)) &&
      node.initializer.body
    ) {
      fns.push({ name: node.name.text, fn: node.initializer });
    }
    ts.forEachChild(node, visit);
  }
  visit(sourceFile);
  return fns;
}

function collectCallsInNode(rootNode) {
  const calls = [];
  function visit(node) {
    if (ts.isCallExpression(node)) calls.push(node);
    ts.forEachChild(node, visit);
  }
  visit(rootNode);
  return calls;
}

function matchRpcOrWrapperCall(callExpr, wrappers) {
  const expr = unwrap(callExpr.expression);
  if (
    ts.isPropertyAccessExpression(expr) &&
    expr.name.text === "rpc" &&
    callExpr.arguments.length >= 1
  ) {
    return {
      kind: "rpc",
      fnExpr: callExpr.arguments[0],
      argsExpr: callExpr.arguments[1] ?? null,
    };
  }
  if (ts.isIdentifier(expr)) {
    const wrapper = wrappers.get(expr.text);
    if (wrapper) {
      return { kind: "wrapper", wrapper };
    }
  }
  return null;
}

function discoverFileWrappers(sourceFile) {
  const namedFns = namedFunctionsInFile(sourceFile);
  const wrappers = new Map();
  const forwardedCallNodes = new Set();

  let changed = true;
  while (changed) {
    changed = false;
    for (const { name, fn } of namedFns) {
      if (wrappers.has(name)) continue;

      const paramIndex = new Map();
      fn.parameters.forEach((param, idx) => {
        if (ts.isIdentifier(param.name)) paramIndex.set(param.name.text, idx);
      });

      const innerCalls = collectCallsInNode(fn.body);
      for (const innerCall of innerCalls) {
        const matched = matchRpcOrWrapperCall(innerCall, wrappers);
        if (!matched) continue;

        let fnParamIndex = null;
        let fixedFnName = null;
        let argsParamIndex = null;
        let fixedArgKeys = null;

        if (matched.kind === "rpc") {
          const fnUnwrapped = unwrap(matched.fnExpr);
          if (ts.isIdentifier(fnUnwrapped) && paramIndex.has(fnUnwrapped.text)) {
            fnParamIndex = paramIndex.get(fnUnwrapped.text);
          } else {
            fixedFnName = stringLiteralValue(matched.fnExpr);
          }

          if (matched.argsExpr) {
            const argsUnwrapped = unwrap(matched.argsExpr);
            if (ts.isIdentifier(argsUnwrapped) && paramIndex.has(argsUnwrapped.text)) {
              argsParamIndex = paramIndex.get(argsUnwrapped.text);
            } else {
              const literalArgs = extractObjectLiteralKeys(matched.argsExpr);
              if (literalArgs) fixedArgKeys = literalArgs.keys;
            }
          } else {
            fixedArgKeys = [];
          }
        } else {
          const target = matched.wrapper;
          if (target.fnParamIndex !== null) {
            const passedFn = innerCall.arguments[target.fnParamIndex];
            const unwrappedFn = passedFn ? unwrap(passedFn) : null;
            if (unwrappedFn && ts.isIdentifier(unwrappedFn) && paramIndex.has(unwrappedFn.text)) {
              fnParamIndex = paramIndex.get(unwrappedFn.text);
            } else if (passedFn) {
              fixedFnName = stringLiteralValue(passedFn);
            }
          } else {
            fixedFnName = target.fixedFnName;
          }

          if (target.argsParamIndex !== null) {
            const passedArgs = innerCall.arguments[target.argsParamIndex];
            const unwrappedArgs = passedArgs ? unwrap(passedArgs) : null;
            if (unwrappedArgs && ts.isIdentifier(unwrappedArgs) && paramIndex.has(unwrappedArgs.text)) {
              argsParamIndex = paramIndex.get(unwrappedArgs.text);
            } else if (passedArgs) {
              const literalArgs = extractObjectLiteralKeys(passedArgs);
              if (literalArgs) fixedArgKeys = literalArgs.keys;
            } else {
              fixedArgKeys = [];
            }
          } else {
            fixedArgKeys = target.fixedArgKeys;
          }
        }

        const forwardsParam = fnParamIndex !== null || argsParamIndex !== null;
        const resolvedFn = fnParamIndex !== null || fixedFnName !== null;
        const resolvedArgs = argsParamIndex !== null || fixedArgKeys !== null;

        if (forwardsParam && resolvedFn && resolvedArgs) {
          wrappers.set(name, {
            fnParamIndex,
            fixedFnName,
            argsParamIndex,
            fixedArgKeys,
          });
          forwardedCallNodes.add(innerCall);
          changed = true;
          break;
        }
      }
    }
  }

  return { wrappers, forwardedCallNodes };
}

/**
 * Extracts every Supabase `.rpc(...)` call site in `lib/` and `app/`, resolving local file
 * wrappers via intra-procedural AST analysis.
 */
export function extractRpcCalls(root = ".") {
  const dirs = ["lib", "app"]
    .map((dir) => join(root, dir))
    .filter((full) => {
      try {
        return statSync(full).isDirectory();
      } catch {
        return false;
      }
    });

  const files = dirs.flatMap((dir) => collectSourceFiles(dir)).sort();
  const calls = [];
  const unresolved = [];

  for (const fullPath of files) {
    const relPath = relative(root, fullPath).replaceAll("\\", "/");
    const source = readFileSync(fullPath, "utf8");
    const scriptKind = fullPath.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
    const sourceFile = ts.createSourceFile(fullPath, source, ts.ScriptTarget.Latest, true, scriptKind);

    const { wrappers, forwardedCallNodes } = discoverFileWrappers(sourceFile);
    const allCalls = collectCallsInNode(sourceFile);

    for (const callExpr of allCalls) {
      if (forwardedCallNodes.has(callExpr)) continue;

      const matched = matchRpcOrWrapperCall(callExpr, wrappers);
      if (!matched) continue;

      const line = lineOf(sourceFile, callExpr);
      let fnName = null;
      let argKeys = null;
      let reason = null;

      if (matched.kind === "rpc") {
        fnName = stringLiteralValue(matched.fnExpr);
        if (!fnName) {
          reason = `dynamic RPC name (${matched.fnExpr.getText(sourceFile)})`;
        } else if (!matched.argsExpr) {
          argKeys = [];
        } else {
          const parsed = extractObjectLiteralKeys(matched.argsExpr);
          if (!parsed) {
            reason = `non-literal args for ${fnName} (${matched.argsExpr.getText(sourceFile)})`;
          } else {
            argKeys = parsed.keys;
          }
        }
      } else {
        const w = matched.wrapper;
        if (w.fnParamIndex !== null) {
          const arg = callExpr.arguments[w.fnParamIndex];
          fnName = arg ? stringLiteralValue(arg) : null;
          if (!fnName) {
            reason = `dynamic RPC name passed to wrapper ${callExpr.expression.getText(sourceFile)}`;
          }
        } else {
          fnName = w.fixedFnName;
        }

        if (!reason) {
          if (w.argsParamIndex !== null) {
            const arg = callExpr.arguments[w.argsParamIndex];
            if (!arg) {
              argKeys = [];
            } else {
              const parsed = extractObjectLiteralKeys(arg);
              if (!parsed) {
                reason = `non-literal args passed for ${fnName} (${arg.getText(sourceFile)})`;
              } else {
                argKeys = parsed.keys;
              }
            }
          } else {
            argKeys = w.fixedArgKeys ?? [];
          }
        }
      }

      if (reason || !fnName || !argKeys) {
        unresolved.push({ file: relPath, line, detail: reason ?? "unresolved rpc call" });
      } else {
        calls.push({ file: relPath, line, fn: fnName, argKeys });
      }
    }
  }

  return { calls, unresolved, fileCount: files.length };
}

/**
 * Converts `pg_proc` metadata rows into a map of `proname -> overloads[]`.
 */
export function parsePgProcRows(rows) {
  const signatures = new Map();
  for (const row of rows) {
    const names = Array.isArray(row.arg_names) ? row.arg_names : [];
    const modes = Array.isArray(row.arg_modes) ? row.arg_modes : [];
    const pronargs = Number(row.pronargs ?? 0);
    const pronargdefaults = Number(row.pronargdefaults ?? 0);

    let inParams;
    if (modes.length === 0) {
      inParams = names.slice(0, pronargs);
    } else {
      inParams = [];
      for (let i = 0; i < names.length; i += 1) {
        const mode = modes[i];
        if (mode === "i" || mode === "b" || mode === "v") {
          inParams.push(names[i]);
        }
      }
    }

    const requiredCount = Math.max(0, inParams.length - pronargdefaults);
    const requiredParams = inParams.slice(0, requiredCount);
    const overloads = signatures.get(row.proname) ?? [];
    overloads.push({ inParams, requiredParams });
    signatures.set(row.proname, overloads);
  }
  return signatures;
}

/**
 * Checks extracted `.rpc(...)` calls against PostgreSQL `api.*` signatures.
 * Returns an array of mismatch error strings (empty when every call matches).
 */
export function checkContracts(calls, signatures) {
  if (calls.length === 0) {
    return ["no RPC calls were extracted from lib/ or app/"];
  }

  const errors = [];
  for (const call of calls) {
    const overloads = signatures.get(call.fn);
    if (!overloads || overloads.length === 0) {
      errors.push(`${call.file}:${call.line}: api.${call.fn} does not exist in schema api`);
      continue;
    }

    const matched = overloads.some((overload) => {
      const allowed = new Set(overload.inParams);
      if (!call.argKeys.every((key) => allowed.has(key))) return false;
      const supplied = new Set(call.argKeys);
      return overload.requiredParams.every((req) => supplied.has(req));
    });

    if (!matched) {
      const expected = overloads
        .map(
          (overload) =>
            `(${overload.inParams
              .map((name) => (overload.requiredParams.includes(name) ? name : `${name}?`))
              .join(", ")})`,
        )
        .join(" | ");
      errors.push(
        `${call.file}:${call.line}: api.${call.fn} called with {${call.argKeys.join(", ")}} ` +
          `does not match ${expected}`,
      );
    }
  }

  return errors;
}

function queryPgProc() {
  let raw;
  try {
    raw = execFileSync("psql", [DB_URL, "-t", "-A", "-v", "ON_ERROR_STOP=1", "-c", PG_PROC_SQL], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    });
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
    raw = execFileSync(
      "docker",
      ["exec", "-i", CONTAINER, "psql", "-U", "postgres", "-d", "postgres", "-t", "-A", "-v", "ON_ERROR_STOP=1"],
      { input: PG_PROC_SQL, encoding: "utf8", stdio: ["pipe", "pipe", "pipe"] },
    );
  }
  return JSON.parse(raw.trim() || "[]");
}

const invokedDirectly =
  Boolean(process.argv[1]) && resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (invokedDirectly) {
  const { calls, unresolved, fileCount } = extractRpcCalls(".");
  if (unresolved.length > 0) {
    for (const item of unresolved) {
      console.error(`${item.file}:${item.line}: unresolved RPC call: ${item.detail}`);
    }
    process.exit(1);
  }

  const rows = queryPgProc();
  const signatures = parsePgProcRows(rows);
  const errors = checkContracts(calls, signatures);
  if (errors.length > 0) {
    for (const err of errors) console.error(err);
    process.exit(1);
  }

  console.log(
    `OK: ${calls.length} RPC call sites across ${fileCount} files match ${signatures.size} api.* functions`,
  );
}
