// 25 % PWM on D9 (Timer1, phase-correct, ~490 Hz).
void setup() {
  pinMode(9, OUTPUT);
  analogWrite(9, 64);
}

void loop() {}
