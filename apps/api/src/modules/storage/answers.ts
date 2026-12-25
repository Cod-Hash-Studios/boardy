import { AppError, notFound } from "../../common/errors";
import { StorageFailed, StorageRefused } from "./service";

/**
 * For a client that sent the object itself: too large 413, type or bytes unlike the
 * declaration 415, unknown upload 404 `UPLOAD_NOT_FOUND`, the store 503. Anything else is
 * rethrown as a fault.
 */
function answerOf(error: unknown): unknown {
  if (error instanceof StorageRefused) {
    // Asking to upload to a purpose clients do not upload to is the code's fault, a 500.
    if (error.refusal === "not_uploadable") return error;
    if (error.refusal === "too_large")
      return new AppError("The object is larger than allowed", "PAYLOAD_TOO_LARGE");
    if (error.refusal === "type_refused" || error.refusal === "declared_mismatch")
      return new AppError("The upload is not of the type declared", "UNSUPPORTED_MEDIA_TYPE");
    return notFound("Upload not found", "UPLOAD_NOT_FOUND");
  }
  if (error instanceof StorageFailed)
    return new AppError("The object store is unavailable", "SERVICE_UNAVAILABLE");
  return error;
}

export async function answeredAsTheApi<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    throw answerOf(error);
  }
}
