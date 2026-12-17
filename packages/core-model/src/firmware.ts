import { z } from 'zod';

/**
 * Firmware for microcontroller parts (schema v4). Sources are stored with the
 * project; binaries are never stored — they are rebuilt by the firmware build
 * service from these sources.
 */

export const FIRMWARE_LIMITS = {
  projects: 8,
  filesPerProject: 32,
  fileBytes: 256 * 1024,
  totalBytes: 1024 * 1024,
} as const;

export const FIRMWARE_FILE_NAME = /^[A-Za-z_][A-Za-z0-9_-]{0,63}\.(ino|c|cpp|cc|h|hpp|S)$/;

export const FirmwareFileSchema = z.object({
  name: z.string().regex(FIRMWARE_FILE_NAME, 'File names are letters, digits, _ and - with a .ino, .c, .cpp, .cc, .h, .hpp or .S extension'),
  content: z.string().max(FIRMWARE_LIMITS.fileBytes),
});
export type FirmwareFile = z.infer<typeof FirmwareFileSchema>;

export const FirmwareLanguageSchema = z.enum(['arduino', 'avr-c']);
export type FirmwareLanguage = z.infer<typeof FirmwareLanguageSchema>;

export const FirmwareProjectSchema = z.object({
  /** The microcontroller part (schematic component id) this firmware runs on. */
  componentId: z.string().min(1).max(64).regex(/^[A-Za-z0-9_\-:.]+$/),
  target: z.literal('atmega328p'),
  language: FirmwareLanguageSchema,
  files: z.array(FirmwareFileSchema).min(1).max(FIRMWARE_LIMITS.filesPerProject),
  /** Arduino: the sketch whose name the build uses. avr-c: the file opened first. */
  mainFile: z.string().min(1).max(80),
});
export type FirmwareProject = z.infer<typeof FirmwareProjectSchema>;

export const ARDUINO_BLINK_SKETCH = `// Blink: the on-board LED (and anything on D13) toggles every 500 ms.
void setup() {
  pinMode(LED_BUILTIN, OUTPUT);
  Serial.begin(9600);
  Serial.println("Blink started");
}

void loop() {
  digitalWrite(LED_BUILTIN, HIGH);
  delay(500);
  digitalWrite(LED_BUILTIN, LOW);
  delay(500);
}
`;

/** A new Arduino sketch for a freshly placed board. */
export function defaultFirmware(componentId: string): FirmwareProject {
  return { componentId, target: 'atmega328p', language: 'arduino', files: [{ name: 'sketch.ino', content: ARDUINO_BLINK_SKETCH }], mainFile: 'sketch.ino' };
}

/** Problems zod cannot express, for one firmware project. */
export function firmwareIssues(fw: FirmwareProject): string[] {
  const issues: string[] = [];
  const names = fw.files.map((f) => f.name.toLowerCase());
  if (new Set(names).size !== names.length) issues.push('Firmware file names must be unique');
  if (!fw.files.some((f) => f.name === fw.mainFile)) issues.push(`Firmware main file ${fw.mainFile} is not one of its files`);
  if (fw.language === 'arduino' && !fw.mainFile.endsWith('.ino')) issues.push('An Arduino sketch needs a .ino main file');
  if (fw.files.reduce((n, f) => n + f.content.length, 0) > FIRMWARE_LIMITS.totalBytes) issues.push(`Firmware sources exceed ${FIRMWARE_LIMITS.totalBytes} bytes`);
  return issues;
}
