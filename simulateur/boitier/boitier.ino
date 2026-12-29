// Boîtier du simulateur de parapente : l'ordinateur le voit comme une manette USB.
// Carte : Arduino Leonardo ou Pro Micro 5 V (ATmega32U4). Aucune bibliothèque à installer.
//
//   A0  potentiomètre du frein gauche        D4  bouton GONFLER / COURIR
//   A1  potentiomètre du frein droit         D5  bouton VUE
//   A2  accélérateur au pied (facultatif)    D6  contact de la poignée de secours
//   D2  SDA du capteur GY-521 (MPU-6050)     D3  SCL du capteur
//
// Le jeu apprend lui-même le sens et la course de chaque capteur : rien à régler ici.
#include <HID.h>
#include <Wire.h>

const bool AVEC_ACCELERATEUR = false;   // true si un potentiomètre est branché sur A2

const uint8_t FREIN_G = A0, FREIN_D = A1, ACCELERATEUR = A2;
const uint8_t BOUTONS[] = {4, 5, 6};    // l'autre fil de chaque bouton va sur GND
const uint8_t MPU = 0x68;
const float PLEINE_ECHELLE = 30;        // degrés d'inclinaison pour la valeur maximale
const uint8_t RAPPORT = 4;

static const uint8_t DESCRIPTEUR[] PROGMEM = {
  0x05, 0x01,        // Generic Desktop
  0x09, 0x04,        // Joystick
  0xA1, 0x01,        // Collection (Application)
  0x85, RAPPORT,     //   Report ID
  0x05, 0x09,        //   Boutons
  0x19, 0x01,        //   1
  0x29, 0x08,        //   à 8
  0x15, 0x00,        //   0
  0x25, 0x01,        //   à 1
  0x75, 0x01,        //   1 bit
  0x95, 0x08,        //   fois 8
  0x81, 0x02,        //   Input
  0x05, 0x01,        //   Generic Desktop
  0x09, 0x30,        //   X  : inclinaison de la sellette
  0x09, 0x31,        //   Y  : frein gauche
  0x09, 0x32,        //   Z  : frein droit
  0x09, 0x33,        //   Rx : accélérateur
  0x16, 0x01, 0x80,  //   -32767
  0x26, 0xFF, 0x7F,  //   à 32767
  0x75, 0x10,        //   16 bits
  0x95, 0x04,        //   fois 4
  0x81, 0x02,        //   Input
  0xC0
};

struct __attribute__((packed)) Etat {
  uint8_t boutons;
  int16_t axes[4];
};

bool capteur = false;
float angle = 0;
unsigned long avant = 0, essai = 0;

bool ecrire(uint8_t registre, uint8_t valeur) {
  Wire.beginTransmission(MPU);
  Wire.write(registre);
  Wire.write(valeur);
  return Wire.endTransmission() == 0;
}

bool demarrerCapteur() {
  return ecrire(0x6B, 0x01)      // réveil
      && ecrire(0x1A, 0x03)      // filtre à 44 Hz
      && ecrire(0x1B, 0x00)      // gyroscope ±250 °/s
      && ecrire(0x1C, 0x00);     // accéléromètre ±2 g
}

int16_t mot() {
  uint8_t haut = Wire.read();
  return (int16_t)((uint16_t)haut << 8 | (uint8_t)Wire.read());
}

// Roulis de la sellette : le gyroscope pour la rapidité, la gravité pour ne pas dériver.
void lireCapteur(float dt) {
  Wire.beginTransmission(MPU);
  Wire.write(0x3B);
  if (Wire.endTransmission(false) != 0 || Wire.requestFrom(MPU, (uint8_t)14) != 14) {
    capteur = false;
    return;
  }
  mot();                                   // accélération X, inutile
  float ay = mot(), az = mot();
  mot();                                   // température
  float gx = mot() / 131.0;                // °/s
  mot(); mot();
  float gravite = atan2(ay, az) * RAD_TO_DEG;
  angle += gx * dt;
  float ecart = gravite - angle;
  if (ecart > 180) ecart -= 360;
  if (ecart < -180) ecart += 360;
  angle += ecart * min(1.0, dt / 0.5);
}

int16_t versAxe(float v) {                 // v entre -1 et 1
  return (int16_t)(constrain(v, -1.0f, 1.0f) * 32767);
}

int16_t potentiometre(uint8_t broche, float &lisse) {
  uint16_t somme = 0;
  for (uint8_t i = 0; i < 16; i++) somme += analogRead(broche);
  lisse += (somme / 16.0f - lisse) * 0.4f;
  return versAxe(lisse / 511.5f - 1);
}

void setup() {
  static HIDSubDescriptor noeud(DESCRIPTEUR, sizeof(DESCRIPTEUR));
  HID().AppendDescriptor(&noeud);
  for (uint8_t b : BOUTONS) pinMode(b, INPUT_PULLUP);
  Wire.begin();
  Wire.setClock(100000);
  Wire.setWireTimeout(5000, true);         // un fil débranché ne bloque pas les freins
  capteur = demarrerCapteur();
  avant = micros();
}

void loop() {
  static float gauche = 512, droite = 512, pied = 512;
  unsigned long maintenant = micros();
  if (maintenant - avant < 10000) return;  // 100 envois par seconde
  float dt = min((maintenant - avant) * 1e-6f, 0.1f);
  avant = maintenant;

  if (capteur) {
    lireCapteur(dt);
  } else if (millis() - essai > 1000) {
    essai = millis();
    capteur = demarrerCapteur();
  }

  Etat etat;
  etat.boutons = 0;
  for (uint8_t i = 0; i < sizeof(BOUTONS); i++) {
    if (digitalRead(BOUTONS[i]) == LOW) etat.boutons |= 1 << i;
  }
  etat.axes[0] = capteur ? versAxe(angle / PLEINE_ECHELLE) : 0;
  etat.axes[1] = potentiometre(FREIN_G, gauche);
  etat.axes[2] = potentiometre(FREIN_D, droite);
  etat.axes[3] = AVEC_ACCELERATEUR ? potentiometre(ACCELERATEUR, pied) : 0;
  HID().SendReport(RAPPORT, &etat, sizeof(etat));
}
