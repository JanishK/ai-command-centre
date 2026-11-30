// All amounts are stored as integer minor units (pence) to avoid float errors.
export const toMinor = (major: number) => Math.round(major * 100);
export const toMajor = (minor: number) => minor / 100;
