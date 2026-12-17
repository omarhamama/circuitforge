// Echoes every received byte back in upper case at 115200 baud.
void setup() {
  Serial.begin(115200);
}

void loop() {
  if (Serial.available() > 0) {
    int c = Serial.read();
    Serial.write(toupper(c));
  }
}
