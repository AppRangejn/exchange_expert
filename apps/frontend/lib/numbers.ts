// "-100.0000000000" -> "-100". Works with the text: Number() would show a very
// small quantity as "1e-8"
export const short = (value: string) =>
  value.includes('.') ? value.replace(/\.?0+$/, '') : value;
