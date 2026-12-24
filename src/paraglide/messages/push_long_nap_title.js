/* eslint-disable */
import { getLocale, experimentalStaticLocale } from '../runtime.js';

/** @typedef {import('../runtime.js').LocalizedString} LocalizedString */

/** @typedef {{ name: NonNullable<unknown> }} Push_Long_Nap_TitleInputs */

const fr_push_long_nap_title = /** @type {(inputs: Push_Long_Nap_TitleInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`${i?.name} : sieste de plus de 4 h`)
};

const en_push_long_nap_title = /** @type {(inputs: Push_Long_Nap_TitleInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`${i?.name}: nap over 4 h`)
};

/**
* | output |
* | --- |
* | "{name}: nap over 4 h" |
*
* @param {Push_Long_Nap_TitleInputs} inputs
* @param {{ locale?: "fr" | "en" }} options
* @returns {LocalizedString}
*/
export const push_long_nap_title = /** @type {((inputs: Push_Long_Nap_TitleInputs, options?: { locale?: "fr" | "en" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Push_Long_Nap_TitleInputs, { locale?: "fr" | "en" }, {}>} */ ((inputs, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "en") return en_push_long_nap_title(inputs)
	return fr_push_long_nap_title(inputs)
});