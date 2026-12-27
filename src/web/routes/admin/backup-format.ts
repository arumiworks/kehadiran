const INDONESIAN_MONTHS = [
  "Januari",
  "Februari",
  "Maret",
  "April",
  "Mei",
  "Juni",
  "Juli",
  "Agustus",
  "September",
  "Oktober",
  "November",
  "Desember",
] as const;

export function formatBackupDate(dateKey: string): string {
  const parts = dateKey.split("-");
  const year = parts[0] ?? "";
  const monthIndex = Number(parts[1] ?? "0") - 1;
  const dayNumber = Number(parts[2] ?? "0");
  const monthName = INDONESIAN_MONTHS[monthIndex];

  if (!year || !monthName || !Number.isFinite(dayNumber) || dayNumber <= 0) {
    return dateKey;
  }

  return `${dayNumber} ${monthName} ${year}`;
}

export function formatBackupDateTime(iso: string, timeZone: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return iso;
  }

  try {
    const dateKey = new Intl.DateTimeFormat("en-CA", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(date);
    const time = new Intl.DateTimeFormat("en-GB", {
      timeZone,
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    })
      .format(date)
      .replace(":", ".");
    return `${formatBackupDate(dateKey)}, ${time}`;
  } catch {
    return iso;
  }
}

export function formatCount(value: number): string {
  return value.toLocaleString("id-ID");
}
