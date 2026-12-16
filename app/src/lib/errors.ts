import type { ApiErrorCode } from "./types";

export class ApiFailure extends Error {
  constructor(public code: ApiErrorCode) {
    super(code);
  }
}
