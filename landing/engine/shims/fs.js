// The browser has no files. CashSight's file readers are only used from the command line; here they say so.
const no = () => { throw new Error("Reading files from disk is not available in the browser."); };
export const readFileSync = no;
export const appendFileSync = no;
export const writeFileSync = no;
export const existsSync = () => false;
