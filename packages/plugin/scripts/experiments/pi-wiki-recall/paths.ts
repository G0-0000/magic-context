import { lstatSync, realpathSync } from "node:fs";
import { dirname, isAbsolute, relative, resolve, sep } from "node:path";

export function experimentPath(root: string, path: string): string {
    if (!path || isAbsolute(path)) throw new Error(`expected an experiment-relative path: ${path}`);
    const base = realpathSync(root);
    const target = resolve(base, path);
    const inside = (candidate: string): boolean => {
        const rel = relative(base, candidate);
        return rel !== "" && rel !== ".." && !rel.startsWith(`..${sep}`) && !isAbsolute(rel);
    };
    if (!inside(target)) throw new Error(`path is outside the experiment: ${path}`);
    let existing = target;
    while (true) {
        try {
            lstatSync(existing);
            break;
        } catch (error) {
            if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
            existing = dirname(existing);
        }
    }
    if (existing !== base && !inside(realpathSync(existing))) {
        throw new Error(`path is outside the experiment: ${path}`);
    }
    return target;
}

export function pathArgument(args: string[], name: string, fallback: string): string {
    const prefix = `--${name}=`;
    const matches = args.filter((arg) => arg.startsWith(prefix));
    if (matches.length > 1) throw new Error(`duplicate --${name} argument`);
    return matches.length ? matches[0].slice(prefix.length) : fallback;
}
