export const join = (...parts) => parts.filter((p) => typeof p === "string" && p !== "").join("/");
