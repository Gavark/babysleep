/* eslint-disable */
import { getLocale, experimentalStaticLocale } from '../runtime.js';

/** @typedef {import('../runtime.js').LocalizedString} LocalizedString */

/** @typedef {{}} Push_Long_Nap_BodyInputs */

const fr_push_long_nap_body = /** @type {(inputs: Push_Long_Nap_BodyInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`La sieste est toujours en cours. As-tu oublié de l'arrêter ?`)
};

const en_push_long_nap_body = /** @type {(inputs: Push_Long_Nap_BodyInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`The nap is still running. Did you forget to end it?`)
};

/**
* | output |
* | --- |
* | "The nap is still running. Did you forget to end it?" |
*
* @param {Push_Long_Nap_BodyInputs} inputs
* @param {{ locale?: "fr" | "en" }} options
* @returns {LocalizedString}
*/
export const push_long_nap_body = /** @type {((inputs?: Push_Long_Nap_BodyInputs, options?: { locale?: "fr" | "en" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Push_Long_Nap_BodyInputs, { locale?: "fr" | "en" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "en") return en_push_long_nap_body(inputs)
	return fr_push_long_nap_body(inputs)
});