/** Whole rupees with Indian digit grouping: 123456 → "₹1,23,456", -5000 → "-₹5,000". */
export const rupees = (amount: number): string => {
  const whole = Math.round(amount);
  const text = `₹${Math.abs(whole).toLocaleString("en-IN")}`;
  return whole < 0 ? `-${text}` : text;
};
