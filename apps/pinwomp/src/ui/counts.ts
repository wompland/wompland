/** Such as `1 pin` and `2,300 pins`. */
export const countPins = (count: number): string =>
  `${count.toLocaleString('en-US')} ${count === 1 ? 'pin' : 'pins'}`;
