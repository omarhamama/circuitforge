/* Bare-metal AVR C: toggles PB5 (Arduino D13) every 250 ms. */
#include <avr/io.h>
#include <util/delay.h>

int main(void) {
  DDRB |= _BV(PB5);
  for (;;) {
    PORTB ^= _BV(PB5);
    _delay_ms(250);
  }
}
