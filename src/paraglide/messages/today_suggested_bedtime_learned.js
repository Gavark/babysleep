/* eslint-disable */
import { getLocale, experimentalStaticLocale } from '../runtime.js';

/** @typedef {import('../runtime.js').LocalizedString} LocalizedString */

/** @typedef {{ days: NonNullable<unknown> }} Today_Suggested_Bedtime_LearnedInputs */

const fr_today_suggested_bedtime_learned = /** @type {(inputs: Today_Suggested_Bedtime_LearnedInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`D'après ${i?.days} jours récents et la journée en cours`)
};

const en_today_suggested_bedtime_learned = /** @type {(inputs: Today_Suggested_Bedtime_LearnedInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`From ${i?.days} recent days and today so far`)
};

/**
* | output |
* | --- |
* | "From {days} recent days and today so far" |
*
* @param {Today_Suggested_Bedtime_LearnedInputs} inputs
* @param {{ locale?: "fr" | "en" }} options
* @returns {LocalizedString}
*/
export const today_suggested_bedtime_learned = /** @type {((inputs: Today_Suggested_Bedtime_LearnedInputs, options?: { locale?: "fr" | "en" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Today_Suggested_Bedtime_LearnedInputs, { locale?: "fr" | "en" }, {}>} */ ((inputs, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "en") return en_today_suggested_bedtime_learned(inputs)
	return fr_today_suggested_bedtime_learned(inputs)
});