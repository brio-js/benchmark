import { start, startFromAddress } from "./app";
import { preview } from "./preview";

const params = new URLSearchParams(location.search);
if (params.has("preview")) void preview(params);
else if (params.has("run")) void startFromAddress(params);
else start();
