// Simulateur : une vraie sellette et de vraies commandes, reliées par un boîtier USB
// que le navigateur voit comme une manette quelconque. Le jeu apprend ici quel capteur
// fait quoi, dans quel sens et sur quelle course.
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

export const STEPS = [
  { id: 'rest', text: 'Assieds-toi bien au milieu, bras hauts, et ne bouge plus.' },
  { id: 'left', text: 'Tire la commande GAUCHE jusqu\'en bas et garde-la.' },
  { id: 'right', text: 'Tire la commande DROITE jusqu\'en bas et garde-la.' },
  { id: 'leanLeft', text: 'Penche-toi à GAUCHE dans la sellette, comme pour tourner, et reste.' },
  { id: 'leanRight', text: 'Penche-toi à DROITE dans la sellette et reste.' },
  { id: 'go', button: true, text: 'Appuie sur le bouton GONFLER / COURIR.' },
  { id: 'view', button: true, optional: true, text: 'Appuie sur le bouton VUE.' },
  { id: 'reserve', button: true, optional: true, text: 'Tire la fausse poignée de SECOURS.' },
  { id: 'accel', optional: true, text: 'Pousse l\'accélérateur à fond avec les pieds et reste.' },
];
const MOVE = 0.1;        // déplacement minimal pour reconnaître un capteur
const LEAN = 0.08;       // l'inclinaison est plus discrète que la course d'un frein
const STILL = 0.07;      // tremblement toléré pendant la tenue
const HOLD = 1;          // secondes à tenir

/** Réglage guidé, sans les mains : chaque position est retenue quand elle est tenue une seconde. */
export class Calibration {
  constructor(id) {
    this.result = { id };
    this.index = 0;
    this.enter();
  }
  get step() { return STEPS[this.index]; }
  get done() { return this.index >= STEPS.length; }
  enter() { this.held = 0; this.low = this.high = null; this.releasing = false; this.warning = ''; }
  next() { this.index++; this.enter(); this.releasing = !this.done; }
  skip() { if (this.step?.optional) this.next(); }

  /** Avance avec les valeurs brutes du boîtier. Renvoie la part de la tenue déjà faite, de 0 à 1. */
  feed(axes, buttons, dt) {
    if (this.done) return 1;
    const { result } = this, { id, button } = this.step;
    const moving = () => {                 // tremble-t-on trop pour retenir la position ?
      this.low = axes.map((v, i) => Math.min(v, this.low?.[i] ?? v));
      this.high = axes.map((v, i) => Math.max(v, this.high?.[i] ?? v));
      const still = axes.every((_, i) => this.high[i] - this.low[i] < STILL);
      if (!still) { this.held = 0; this.low = [...axes]; this.high = [...axes]; }
      return !still;
    };
    const middle = i => (this.low[i] + this.high[i]) / 2;

    if (id === 'rest') {
      if (!moving()) this.held += dt;
      if (this.held >= HOLD) {
        this.rest = axes.map((_, i) => middle(i));
        this.restButtons = [...buttons];
        this.next();
        this.releasing = false;
        return 0;
      }
      return this.held / HOLD;
    }
    // Entre deux gestes, on attend que tout soit relâché.
    if (this.releasing) {
      const back = button || Object.values(result).every(c => typeof c?.axis !== 'number'
        || Math.abs(axes[c.axis] - this.rest[c.axis]) < Math.max(0.04, Math.abs(c.full - this.rest[c.axis]) * 0.4));
      if (back && buttons.every((b, i) => b === this.restButtons[i])) this.releasing = false;
      return 0;
    }
    if (button) {
      const i = buttons.findIndex((b, k) => b !== this.restButtons[k]);
      if (i >= 0) { result[id] = { button: i, pressed: buttons[i] }; this.next(); }
      return 0;
    }

    const lean = id.startsWith('lean');
    const taken = [result.left, result.right, result.accel, id === 'accel' && result.leanLeft].filter(Boolean).map(c => c.axis);
    let axis = id === 'leanRight' ? result.leanLeft.axis : -1;
    if (axis < 0) {
      axes.forEach((v, i) => {
        if (!taken.includes(i) && (axis < 0 || Math.abs(v - this.rest[i]) > Math.abs(axes[axis] - this.rest[axis]))) axis = i;
      });
    }
    const delta = axis < 0 ? 0 : axes[axis] - this.rest[axis];
    this.warning = '';
    if (id === 'leanRight' && Math.abs(delta) > LEAN && Math.sign(delta) === Math.sign(result.leanLeft.full - this.rest[axis])) {
      this.warning = 'C\'est le même côté qu\'avant : penche-toi de l\'autre côté.';
      this.held = 0;
      return 0;
    }
    if (Math.abs(delta) < (lean ? LEAN : MOVE)) { this.held = 0; this.low = this.high = null; return 0; }
    if (!moving()) this.held += dt;
    if (this.held >= HOLD) {
      result[id] = { axis, rest: this.rest[axis], full: middle(axis) };
      this.next();
      return 0;
    }
    return this.held / HOLD;
  }
}

const travel = (c, axes, dead) => {
  if (!c || typeof axes[c.axis] !== 'number') return 0;
  return clamp(((axes[c.axis] - c.rest) / (c.full - c.rest) - dead) / (1 - 2 * dead), 0, 1);
};
const pressed = (c, buttons) => !!c && c.button < buttons.length && buttons[c.button] === c.pressed;

/** Commandes de vol d'après le réglage et les valeurs brutes. */
export function readSimulator(cal, axes, buttons) {
  return {
    left: travel(cal.left, axes, 0.03),
    right: travel(cal.right, axes, 0.03),
    accel: travel(cal.accel, axes, 0.05),
    shift: travel(cal.leanRight, axes, 0.08) - travel(cal.leanLeft, axes, 0.08),
    go: pressed(cal.go, buttons), view: pressed(cal.view, buttons), reserve: pressed(cal.reserve, buttons),
  };
}

/** Prend la position actuelle comme nouveau milieu de la sellette. */
export function recentre(cal, axes) {
  const now = axes[cal.leanLeft.axis], by = now - cal.leanLeft.rest;
  for (const c of [cal.leanLeft, cal.leanRight]) { c.rest += by; c.full += by; }
}

export const complete = cal => !!(cal?.left && cal.right && cal.leanLeft && cal.leanRight && cal.go);
