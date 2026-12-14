//! Continents for the team list: national teams by country name (English, Portuguese and Spanish spellings), clubs by the
//! continental competitions the game puts them in. Used to sort "Internacional" and "Outras equipas" in the sidebar.

pub const EUROPE: &str = "Europa";
pub const AFRICA: &str = "África";
pub const NORTH_CENTRAL: &str = "América do Norte e Central";
pub const SOUTH: &str = "América do Sul";
pub const ASIA_OCEANIA: &str = "Ásia e Oceânia";

/// Lower case, no accents, letters and digits only, single spaces ("Côte D'Ivoire" → "cote d ivoire").
fn norm(s: &str) -> String {
    let mut out = String::new();
    for c in s.to_lowercase().chars() {
        let c = match c {
            'á' | 'à' | 'â' | 'ã' | 'ä' => 'a', 'é' | 'è' | 'ê' | 'ë' => 'e', 'í' | 'ì' | 'î' | 'ï' => 'i',
            'ó' | 'ò' | 'ô' | 'õ' | 'ö' => 'o', 'ú' | 'ù' | 'û' | 'ü' => 'u', 'ç' => 'c', 'ñ' => 'n', c => c,
        };
        if c.is_ascii_alphanumeric() { out.push(c); } else if !out.ends_with(' ') && !out.is_empty() { out.push(' '); }
    }
    out.trim().to_string()
}

const TABLE: [(&str, &str); 10] = [
    (EUROPE, "albania|andorra|armenia|austria|azerbaijan|belarus|belgium|bosnia and herzegovina|bulgaria|croatia|cyprus|czech republic|czechia|denmark|england|estonia|faroe islands|finland|france|georgia|germany|gibraltar|greece|hungary|iceland|ireland|republic of ireland|israel|italy|kazakhstan|kosovo|latvia|liechtenstein|lithuania|luxembourg|malta|moldova|montenegro|netherlands|holland|north macedonia|macedonia|northern ireland|norway|poland|portugal|romania|russia|san marino|scotland|serbia|slovakia|slovenia|spain|sweden|switzerland|turkey|turkiye|ukraine|wales|\
        azerbaijao|bielorrussia|belgica|bosnia e herzegovina|bosnia|croacia|chipre|republica checa|chequia|dinamarca|inglaterra|estonia|ilhas faroe|finlandia|franca|alemanha|grecia|hungria|islandia|irlanda|irlanda do norte|italia|cazaquistao|letonia|listenstaine|lituania|luxemburgo|moldavia|paises baixos|holanda|macedonia do norte|noruega|polonia|romenia|escocia|servia|eslovaquia|eslovenia|espanha|suecia|suica|turquia|ucrania|pais de gales|\
        alemania|francia|escocia|eslovaquia|espana|finlandia|islandia|paises bajos|rumania|rusia|suiza|gales|irlanda del norte|chequia|croacia"),
    (AFRICA, "algeria|angola|benin|botswana|burkina faso|burundi|cabo verde|cape verde|cameroon|central african republic|chad|comoros|congo|congo dr|dr congo|democratic republic of the congo|cote d ivoire|ivory coast|djibouti|egypt|equatorial guinea|eritrea|eswatini|swaziland|ethiopia|gabon|gambia|ghana|guinea|guinea bissau|kenya|lesotho|liberia|libya|madagascar|malawi|mali|mauritania|mauritius|morocco|mozambique|namibia|niger|nigeria|rwanda|sao tome and principe|senegal|seychelles|sierra leone|somalia|south africa|south sudan|sudan|tanzania|togo|tunisia|uganda|zambia|zimbabwe|\
        argelia|camaroes|republica centro africana|chade|comores|congo rd|rd congo|costa do marfim|djibuti|egito|guine equatorial|eritreia|essuatini|etiopia|gana|guine|guine bissau|quenia|lesoto|libia|malaui|mauricia|marrocos|mocambique|ruanda|sao tome e principe|seicheles|serra leoa|africa do sul|sudao do sul|sudao|zimbabue|\
        camerun|costa de marfil|egipto|marruecos|sudafrica|tunez|guinea ecuatorial|argelia"),
    (NORTH_CENTRAL, "antigua and barbuda|bahamas|barbados|belize|bermuda|bermudas|canada|cayman islands|costa rica|cuba|curacao|dominica|dominican republic|el salvador|grenada|guatemala|haiti|honduras|jamaica|mexico|montserrat|nicaragua|panama|puerto rico|saint kitts and nevis|saint lucia|saint vincent and the grenadines|trinidad and tobago|united states|usa|us|united states of america|us virgin islands|\
        republica dominicana|granada|porto rico|trindade e tobago|estados unidos|eua|\
        trinidad y tobago|republica dominicana|estados unidos de america"),
    (SOUTH, "argentina|bolivia|brazil|chile|colombia|ecuador|guyana|paraguay|peru|suriname|uruguay|venezuela|brasil|equador|guiana|paraguai|uruguai|surinam"),
    (ASIA_OCEANIA, "afghanistan|bahrain|bangladesh|bhutan|brunei|brunei darussalam|cambodia|china|china pr|chinese taipei|taiwan|hong kong|india|indonesia|iran|iraq|japan|jordan|kuwait|kyrgyzstan|laos|lebanon|macau|malaysia|maldives|mongolia|myanmar|nepal|north korea|korea dpr|oman|pakistan|palestine|philippines|qatar|saudi arabia|singapore|south korea|korea republic|sri lanka|syria|tajikistan|thailand|timor leste|east timor|turkmenistan|united arab emirates|uae|uzbekistan|vietnam|yemen|australia|new zealand|fiji|papua new guinea|solomon islands|vanuatu|new caledonia|tahiti|samoa|tonga|\
        afeganistao|bahrein|butao|camboja|taipe chines|ira|iraque|japao|jordania|quirguistao|libano|malasia|maldivas|mianmar|coreia do norte|paquistao|palestina|filipinas|catar|arabia saudita|singapura|coreia do sul|siria|tajiquistao|tailandia|turquemenistao|emirados arabes unidos|uzbequistao|vietna|iemen|nova zelandia|papua nova guine|ilhas salomao|\
        corea del norte|corea del sur|arabia saudi|emiratos arabes unidos|nueva zelanda|filipinas|tailandia"),
    // Country.bin spellings (European Portuguese)
    (EUROPE, "sao marino|sao marinho|ilhas feroe|monaco"),
    (AFRICA, "congo kinshasa|uniao das comores|rep centro africana|benim|gabao|ilhas mauricias"),
    (NORTH_CENTRAL, "s vicente e granadinas|baamas|ilhas turcas e caicos|santa lucia|sao cristovao e nevis|ilhas virgens brit|ilhas virgens amer|anguila|ilhas caimao|antigua e barbuda|aruba|ilha da curacao"),
    (ASIA_OCEANIA, "barem|oma|guam|taipe chinesa|ilhas cook|vietname|samoa americana|taiti|birmania|nova caledonia|irao|palau|ilhas fiji"),
    (SOUTH, "guiana francesa"),
];

/// Continent of a country (national team) by name, in English, Portuguese or Spanish.
pub fn continent_of_name(name: &str) -> Option<&'static str> {
    let n = norm(name);
    if n.is_empty() { return None; }
    TABLE.iter().find(|(_, names)| names.split('|').any(|x| x == n)).map(|(c, _)| *c)
}

/// Continent hint of a competition name from the game (`UEFA_CHAMPIONS_LEAGUE`, `COPA_LIBERTADORES`, `AFC_CHAMPIONS_LEAGUE`…).
pub fn continent_of_competition(name: &str) -> Option<&'static str> {
    let n = name.to_uppercase();
    let has = |k: &str| n.contains(k);
    if has("UEFA") || n == "EURO" || has("WORLD_CUP_EUROPE") { Some(EUROPE) }
    else if has("LIBERTADORES") || has("SUDAMERICANA") || has("CHAMPIONS_CUP_SA") || has("WORLD_CUP_SAMERICA") { Some(SOUTH) }
    else if has("AFC") || has("CHAMPIONS_CUP_ASIA") || has("WORLD_CUP_ASIA") { Some(ASIA_OCEANIA) }
    else if has("CONCACAF") || has("CHAMPIONS_CUP_NA") || has("WORLD_CUP_NCAMERICA") { Some(NORTH_CENTRAL) }
    else if has("CAF_") || has("AFRICA") { Some(AFRICA) }
    else { None }
}

/// Last resort for generic teams: "ML Default Europe", "ML Default Latinamerica", "ML Default Asia".
pub fn continent_of_keyword(name: &str) -> Option<&'static str> {
    let n = norm(name);
    let has = |k: &str| n.split(' ').any(|w| w == k);
    if has("europe") || has("europa") { Some(EUROPE) }
    else if has("latinamerica") || has("sudamerica") { Some(SOUTH) }
    else if has("asia") || has("oceania") { Some(ASIA_OCEANIA) }
    else if has("africa") { Some(AFRICA) }
    else { None }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn national_names() {
        assert_eq!(continent_of_name("Côte D'Ivoire"), Some(AFRICA));
        assert_eq!(continent_of_name("Congo DR"), Some(AFRICA));
        assert_eq!(continent_of_name("Trinidad and Tobago"), Some(NORTH_CENTRAL));
        assert_eq!(continent_of_name("Brunei Darussalam"), Some(ASIA_OCEANIA));
        assert_eq!(continent_of_name("Bosnia and Herzegovina"), Some(EUROPE));
        assert_eq!(continent_of_name("Países Baixos"), Some(EUROPE));
        assert_eq!(continent_of_name("Brasil"), Some(SOUTH));
        assert_eq!(continent_of_name("Curacao"), Some(NORTH_CENTRAL));
        assert_eq!(continent_of_name("Dynamo Kyiv"), None);
        assert_eq!(continent_of_name("Titans Classics"), None);
    }
    #[test]
    fn competitions_and_keywords() {
        assert_eq!(continent_of_competition("UEFA_CHAMPIONS_LEAGUE"), Some(EUROPE));
        assert_eq!(continent_of_competition("COPA_LIBERTADORES"), Some(SOUTH));
        assert_eq!(continent_of_competition("AFC_CHAMPIONS_LEAGUE"), Some(ASIA_OCEANIA));
        assert_eq!(continent_of_competition("FIFA_WORLD_CUP_AFRICA"), Some(AFRICA));
        assert_eq!(continent_of_competition("ENGLAND_D1_LEAGUE"), None);
        assert_eq!(continent_of_keyword("ML Default Latinamerica"), Some(SOUTH));
    }
}
