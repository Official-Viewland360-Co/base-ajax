import { createClient } from "./client.js";
import { CODES, VERSION } from "./constants.js";
import { ApiError, isApiError } from "./errors.js";
import { transports } from "./transports.js";

const defaultClient = createClient({});

const BaseAjax = Object.freeze({
  ...defaultClient,
  createClient,
  ApiError,
  isApiError,
  transports,
  CODES,
  VERSION,
});

export default BaseAjax;
export { createClient, ApiError, isApiError, transports, CODES, VERSION };




