/** The one sound switch on the landing. It sits over the three levels and leaves them alone. */
export const SOUND_ON_KEY = "bloodtower.soundOn";

/** Sound is on until this Mac turns it off. A blocked store reads as on. */
export const readSoundOn = (storage: Pick<Storage, "getItem"> | undefined): boolean => {
  try {
    return storage?.getItem(SOUND_ON_KEY) !== "off";
  } catch {
    return true;
  }
};

/** A blocked store is not an error: the switch still works for this visit, as the levels do. */
export const writeSoundOn = (storage: Pick<Storage, "setItem"> | undefined, on: boolean): void => {
  try {
    storage?.setItem(SOUND_ON_KEY, on ? "on" : "off");
  } catch {
    // Private windows and blocked site data can refuse writes.
  }
};
