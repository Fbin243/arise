import { isTestFile, isTestSupport } from "./test-rules.js";

export const pkgOf = (file: string): string => /^packages\/([^/]+)\//.exec(file)?.[1] ?? file.split("/")[0] ?? file;

const isTest = (file: string): boolean => isTestFile(file) || isTestSupport(file) || file.startsWith("tests/");

export const isPackageSource = (file: string): boolean => /^packages\/[^/]+\/src\//.test(file) && !isTest(file);
