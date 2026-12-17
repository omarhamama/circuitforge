// Four-way intersection: North-South and East-West take turns.
// Every street has its own red, yellow and green LED: pin -> 220 ohm -> LED -> GND.

const int RED = 0, YELLOW = 1, GREEN = 2;

// Pins of each street's lights: red, yellow, green.
const int NORTH[3] = {2, 3, 4};
const int EAST[3] = {5, 6, 7};
const int SOUTH[3] = {8, 9, 10};
const int WEST[3] = {11, 12, 13};

// Phase lengths in milliseconds.
const unsigned long GREEN_MS = 5000;
const unsigned long YELLOW_MS = 2000;
const unsigned long ALL_RED_MS = 1000;

// Light one lamp of a street and switch its other two off.
void show(const int street[3], int light) {
  for (int i = 0; i < 3; i++) {
    digitalWrite(street[i], i == light ? HIGH : LOW);
  }
}

void phase(const char *name, int northSouth, int eastWest, unsigned long ms) {
  show(NORTH, northSouth);
  show(SOUTH, northSouth);
  show(EAST, eastWest);
  show(WEST, eastWest);
  Serial.println(name);
  delay(ms);
}

void setup() {
  for (int pin = 2; pin <= 13; pin++) {
    pinMode(pin, OUTPUT);
  }
  Serial.begin(9600);
  Serial.println("Traffic lights started");
}

void loop() {
  phase("North-South green, East-West red", GREEN, RED, GREEN_MS);
  phase("North-South yellow, East-West red", YELLOW, RED, YELLOW_MS);
  phase("All red", RED, RED, ALL_RED_MS);
  phase("East-West green, North-South red", RED, GREEN, GREEN_MS);
  phase("East-West yellow, North-South red", RED, YELLOW, YELLOW_MS);
  phase("All red", RED, RED, ALL_RED_MS);
}
