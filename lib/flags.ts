/** Build-time switches. Plain constants, so the bundler drops the code behind
 *  a `false` entirely rather than shipping it dormant. */

/** The 0.3.0 top bar drawn on Rightmove's page. Off from 0.4.0: the side
 *  panel replaces it and nothing is drawn on the portal's page (Rightmove
 *  terms 8.3). Kept one release so it can come back if the panel misbehaves,
 *  then deleted (BUILD-SPEC, order of work 6). */
export const BAR_ENABLED = false;

/** A small mint dot on OUR toolbar icon on listing tabs: "Hauscope has read
 *  this". Not on Rightmove's page. BUILD-SPEC open question 5, recommended
 *  yes; flip here if the answer is no. */
export const TOOLBAR_DOT = true;
