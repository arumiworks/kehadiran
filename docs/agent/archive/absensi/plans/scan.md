# Plan: faster scanning (ABS-27, ABS-28)

The duty teacher sees the name, class, and status as soon as the code is read. Saving to the database happens behind it (D-75).

## Why it is slow today

One scan (`POST /api/attendance/scans`) makes nine calls to Firestore, one after the other: staff account, restore lock, school settings, school day, start of the transaction, NISN index, student, existing record, and commit. The teacher waits for all of them.

After each scan the screen also reloads `/api/attendance/today`, which reads every record of the day. So the reads grow with the square of the number of arrivals. For 700 students that is about 245,000 reads in one morning for one device (700 × 700 ÷ 2), before the refresh every 45 seconds. The [free Firestore quota](https://firebase.google.com/docs/firestore/quotas) is 50,000 reads a day. Which plan the school project uses was not checked.

The rules themselves are sound: Worker time decides the status, a transaction keeps one record per student per day, and a repeated scan returns the first record.

## Part A: a lighter server path (ABS-27)

No rule and no screen changes.

1. Read the staff account, restore lock, settings, and school day at the same time.
2. In the transaction, read the student and the existing record at the same time. The NISN index still comes first.
3. Stop reloading the day after each scan. The screen already adds the new record to its own list.
4. `/today` uses a count query for the totals and reads only the last 20 records.

Expected: from nine steps in a row to about five, and reads per scan that do not grow during the morning. Measure before and after with the Firestore emulator and a fixed delay per call, and write the numbers in the progress note.

## Part B: local first (ABS-28)

### On opening Pindai QR

The device downloads a roster for the day: student ID, NISN, name, class, and whether a record exists, plus the late threshold, the day status, and the server time. It keeps the roster in IndexedDB. Route: `GET /api/attendance/roster`, for `duty_teacher` and `admin` only.

The roster holds active students only, and no birth date, NIS, or photo.

### On a scan

1. Look up the NISN on the device. Show the name, class, and status, and play the tone.
2. Write the scan to a queue in IndexedDB before showing it as saved on the device.
3. Send the queue in the background, up to 25 at a time, to `POST /api/attendance/scans/batch`.
4. Mark each scan as sent when the server confirms it.

If the NISN is not in the roster, ask the server as today, because the student may be new. With no connection, say that the card is not in the list on this device.

Manual entry uses the same queue, with its reason.

### Time

The device clock can be wrong. The app compares it with the server time when the roster loads and on every send, and stores the corrected scan time. The server then:

- works out the status again from the corrected time and its own threshold;
- refuses a time in the future or on another school date;
- stores both the scan time and the time of arrival at the server, and that the time came from a device.

This changes the rule that only Worker time counts. Without it, a student scanned at 06.55 during an outage would be saved as late when the connection returns at 07.20.

### Two devices, one student

The student ID is still the document name, so there is still one record. If a second device sends an earlier time later on, the earlier time wins, unless someone has corrected the record.

### When something goes wrong

| Case                                             | What happens                                                                             |
| ------------------------------------------------ | ---------------------------------------------------------------------------------------- |
| No internet                                      | Scanning goes on. "12 menunggu dikirim" stays on screen                                  |
| Server refuses a scan after the device showed it | It moves to "Perlu diperiksa" with the name and the reason                               |
| Page closed or phone locked                      | The queue stays on the device and is sent the next time the page opens                   |
| Session ended                                    | The queue stays. The teacher signs in again, then it is sent                             |
| Another staff member signs in on that device     | They are told that scans from a colleague are waiting. Only that colleague can send them |
| Restore is running                               | The queue waits                                                                          |
| Signing out with scans waiting                   | The app asks to send them first                                                          |
| A scan still waiting on the next school day      | It is not saved by itself. It is listed under "Perlu diperiksa"                          |

The browser may delay sending while the phone is locked, mainly on an iPhone. The page therefore shows the number waiting, and warns before it closes.

### Data on the device

A duty phone may be a private phone. Remove the roster at sign-out and when the school day changes. Never remove an unsent scan without saying so.

### Not in this stage

Opening the app from nothing without internet needs a service worker. Part B covers a connection that drops while the page is open. Decide on the rest after a few weeks of use.

## Tests

- The first scan wins for the same student on one device and on two devices.
- An outage of ten minutes across the late threshold gives the right status.
- A device clock that is 20 minutes fast or slow gives the right status.
- Reload with ten scans waiting, then send. No record is lost or doubled.
- A day declared a holiday after the roster loaded.
- A student deactivated after the roster loaded.
- The roster route refuses `homeroom_teacher`, `tu`, and `headmaster`.
- In the browser: camera, tones, and the result order from D-43 are unchanged.

Done when a result for a known student appears within 200 ms of the code being read, measured on a phone, and part of a morning with the internet switched off loses nothing. The phone check needs the school.
