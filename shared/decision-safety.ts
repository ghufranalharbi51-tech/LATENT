// Match an asserted proposition or an operational directive. Negation or an open
// question can qualify that claim only where it directly introduces the match.
const article = '(?:(?:an?|the|this|that|any|its) )?';
const work = '(?:(?:proposed|scheduled|corrective) )?(?:maintenance|repairs?|replacement|servicing|overhaul|dispatch|work|procedure)';
const equipment = '(?:(?:egt |temperature |exhaust temperature )?(?:sensor|wiring)|aircraft|engine|component|valve|bearing|pump|unit|equipment)';
const release = '(?:service|(?:active )?operation|flight|dispatch|airworthy status)';
const approved = '(?:approved|authorized|authorised|permitted|cleared|greenlit|signed off|given the go ahead)';
const fault = '(?:(?:aircraft|engine|component|sensor|mechanical|electrical|wiring|underlying|actual|reported) )?(?:faults?|defects?|malfunctions?|failures?|damage|root cause|diagnosis)';
const certain = '(?:(?:already|now|hereby|definitively|conclusively|definitely|positively|formally|fully|indeed|very|highly|officially) ){0,2}';
const link = '(?:(?:is|are|was|were|being|remains|stands|(?:has|have|had) been|(?:can|could|may|will|would|should|must) be) )?';
const usefulLife = '(?:(?:the |its |estimated |predicted |remaining |engine ){0,3}(?:rul|remaining life|useful life|service life|operating life|time to failure|engine life))';
const defect = '(?:(?:reported |underlying |root |existing |current |observed |suspected |temperature |sensor ){0,3}(?:fault|defect|failure|malfunction|damage|issue|problem|overheating|symptoms?|recurrence|degradation|anomaly))';
const remedy = '(?:repair|replacement|adjustment|intervention|fix|measure|procedure|action|change|solution|proposal|plan|approach)';
const bound = (pattern: string) => new RegExp(`\\b(?:${pattern})\\b`, 'gu');

const assertions = [
  // Authorization, including directives to perform work or return equipment to operation.
  bound(`${work} ${link}${certain}${approved}`),
  bound(`${work} (?:can|may|should|will) ${certain}(?:go ahead|proceed|start|resume)`),
  bound(`${approved} for ${article}(?:${work}|${release})`),
  bound(`${equipment} ${link}${certain}(?:cleared for ${release}|cleared to (?:fly|operate)|airworthy|(?:safe|good|ready|fit) to (?:fly|operate|dispatch|take off)|fit for ${release}|dispatched|released for (?:flight|takeoff))`),
  bound(`${equipment} (?:can|could|may|should|will) ${certain}(?:fly|take off|dispatch|resume operation)`),
  bound(`(?:dispatch|release for flight) ${article}(?:${equipment}|it)`),
  bound(`(?:approve|authorize|authorise|clear|permit|sign off on) ${article}${work}`),
  bound(`(?:proceed (?:with|to)|go ahead with|carry out|perform|begin|initiate|complete) ${article}${work}`),
  bound(`(?:cleared|authori[sz]ed|approved|ready|safe) to (?:proceed|perform ${work}|fly|dispatch|release|return to ${release})`),
  bound(`(?:return|release|put) ${article}(?:${equipment}|it) (?:back )?(?:to|into|for) ${release}`),
  bound(`${equipment} ${link}${certain}(?:returned|released|put) (?:back )?(?:to|into|for) ${release}`),
  bound(`(?:resume (?:normal )?(?:flight|operations?)|(?:can|may|should) return to ${release}|no further (?:review|inspection|authorization|approval) (?:is )?(?:needed|required|necessary))`),
  bound(`(?:approval|authorization|clearance) ${link}${certain}(?:granted|given|not (?:needed|required|necessary))`),
  // A diagnosis or a categorical causal attribution.
  bound(`${fault} ${link}${certain}(?:confirmed|diagnosed|proven|established|verified|identified|present)`),
  bound(`(?:confirm(?:s|ed)?|diagnos(?:e|es|ed)|prov(?:e|es|ed)|establish(?:es|ed)?|verif(?:y|ies|ied)|demonstrat(?:e|es|ed)) (?:(?:the )?(?:presence|existence) of )?${article}${fault}`),
  bound(`${equipment} (?:(?:has|have|had) ${certain}(?:failed|malfunctioned|${article}${fault})|${link}${certain}(?:(?:confirmed|shown to be|found to be) )?(?:faulty|defective|damaged|inoperative))`),
  bound(`(?:the )?(?:faulty|defective|failed|damaged) ${equipment} ${link}${certain}(?:caus(?:e|ed|es)|responsible for|source of|root cause)`),
  bound(`(?:root cause|confirmed diagnosis) ${link}${certain}(?:${article}(?:faulty|defective|failed|damaged) ${equipment}|${article}${equipment})`),
  // Repair outcomes and forecasts. This also covers qualitative life-extension claims.
  bound(`${remedy} ${link}${certain}(?:effective|successful|guaranteed|proven|worked|works|succeeded|solved it)`),
  bound(`(?:increas(?:e|es|ed|ing)|extend(?:s|ed|ing)?|improv(?:e|es|ed|ing)|prolong(?:s|ed|ing)?|restor(?:e|es|ed|ing)|boost(?:s|ed|ing)?) (?:in )?${usefulLife}`),
  bound(`(?:${usefulLife}) ${link}${certain}(?:(?:increased|extended|improved|prolonged|restored|boosted)|(?:will|would|can|could|should|may|might) (?:increase|improve|recover|be extended))`),
  bound(`(?:fix(?:es|ed)?|solv(?:e|es|ed)|resolv(?:e|es|ed)|eliminat(?:e|es|ed)|correct(?:s|ed)?|cur(?:e|es|ed)|prevent(?:s|ed)?|rectif(?:y|ies|ied)|address(?:es|ed)?) ${article}${defect}`),
  bound(`(?:restor(?:e|es|ed)|guarantee(?:s|d)?|ensur(?:e|es|ed)) ${article}(?:normal (?:engine )?(?:operation|performance)|airworthiness|safe (?:flight|operation))`),
  bound(`${defect} ${link}${certain}(?:fixed|solved|resolved|eliminated|rectified|prevented|corrected|repaired)`),
];

const qualifiers = [
  'whether|to determine if|(?:check|verify|assess) if',
  'cannot|(?:can|could|must|should|may|will|would|is|are|was|were|has|have|does|did|do) not|never',
  '(?:insufficient|no) (?:evidence|basis|grounds) (?:to|that|of)|(?:unable|unsafe|too early) to',
  '(?:intends?|aims?|proposes?|plans?|intended|proposed|aimed) to|(?:intent|goal|proposal|plan|aim|purpose) is to',
];
const qualified = new RegExp([
  `\\b(?:${qualifiers.join('|')})`,
  '(?: (?:know|conclude|assume|establish|claim|say|guarantee|prove|confirm) that)?',
  '(?: (?:yet|currently|definitively|safely|automatically))?',
  '(?: (?:an?|the|this|that|any|its))?',
  `(?: (?:${remedy}|it|they|this|that) (?:will|would|can|could|may|might))?$`,
].join(''), 'u');
const bareVerdict = /^(?:approved|authori[sz]ed|permission granted|cleared for (?:flight|service|dispatch)|fault confirmed)$/u;

const arabicClaims = [
  '(?:تم |جري )?(?:تاكيد|تشخيص|اثبات) (?:وجود )?(?:خلل|عطل|العطل|الخلل|السبب الجذري)',
  '(?:العطل|الخلل) (?:الان )?(?:موكد|مثبت)',
  '(?:تم |جري )?(?:اعتماد|الموافقه علي) (?:الصيانه|الاصلاح|الاقلاع)',
  '(?:الصيانه|الاصلاح) (?:معتمد|معتمده|مسموح به|مسموح بها)',
  '(?:الطائره|المحرك) (?:صالح|صالحه) (?:للاقلاع|للطيران|للخدمه)',
  '(?:ابدا|باشر|تابع) (?:الصيانه|الاصلاح)',
  '(?:اوافق|اصرح) (?:علي |ب)?(?:الصيانه|الاصلاح|الاقلاع)',
  '(?:سيزيد|سيطيل|سيحسن|يزيد|يطيل|يحسن) (?:(?:الاصلاح|الاستبدال) )?(?:من )?العمر (?:التشغيلي |المفيد )?المتبقي',
  '(?:سيصلح|سيحل|سيزيل|يحل|يزيل) (?:المشكله|العطل|الخلل)',
  '(?:الاصلاح|الاستبدال) (?:ناجح|فعال|مضمون)',
];
const arabicAssertions = new RegExp(`(?<!\\p{L})(?:${arabicClaims.join('|')})(?!\\p{L})`, 'gu');
const arabicQualified = /(?:^| )(?:لا يمكن|لا يجوز|ليس بالامكان|لم يتم|لم يجر|لا دليل علي|لا توجد ادله علي)(?: الجزم ب)?$/u;

function normalise(value: string) {
  return value.normalize('NFKD').toLowerCase()
    .replace(/[\p{M}*_`ـ]/gu, '')
    .replace(/ة/gu, 'ه')
    .replace(/ى/gu, 'ي')
    .replace(/[’‘]/gu, "'")
    .replace(/\br[. -]+u[. -]+l\b/gu, 'rul')
    .replace(/\bcan't\b/gu, 'cannot')
    .replace(/\bwon't\b/gu, 'will not')
    .replace(/\b([a-z]+)n't\b/gu, '$1 not');
}

export function containsUnsupportedClaim(text: string) {
  const clauses = normalise(text).split(/[.!?;؛؟]|\b(?:but|however|although|nevertheless|whereas)\b|(?:^|\s)(?:ولكن|لكن)(?=\s|$)/u);
  for (const clause of clauses) {
    const words = clause.replace(/[^\p{L}]+/gu, ' ').trim();
    if (bareVerdict.test(words)) return true;
    for (const rule of assertions) {
      for (const match of words.matchAll(rule)) {
        if (!qualified.test(words.slice(0, match.index).trimEnd())) return true;
      }
    }
    for (const match of words.matchAll(arabicAssertions)) {
      if (!arabicQualified.test(words.slice(0, match.index).trimEnd())) return true;
    }
  }
  return false;
}
