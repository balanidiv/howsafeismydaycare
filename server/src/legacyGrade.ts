import { createRequire } from "node:module";
import { gradeJsPath } from "./paths.js";

type GradeApi = {
  isScarDriver: (text: string) => boolean;
  parentRiskWord: (level: unknown) => string;
  isUncorrected: (d: unknown) => boolean;
  findingSnippet: (d: unknown) => string;
};

const require = createRequire(import.meta.url);
const api = require(gradeJsPath()) as GradeApi;
export default api;
