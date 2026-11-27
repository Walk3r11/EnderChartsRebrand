const integer = new Intl.NumberFormat("en");
const calendar = new Intl.DateTimeFormat("en", {
  timeZone: "UTC",
  year: "numeric",
  month: "long",
  day: "numeric",
});

export function formatStreams(value: string | null) {
  return value === null ? "Unavailable" : integer.format(BigInt(value));
}

export function formatChartDate(value: string) {
  return calendar.format(new Date(`${value}T00:00:00.000Z`));
}
