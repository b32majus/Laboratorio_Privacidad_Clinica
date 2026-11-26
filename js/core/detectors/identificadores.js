// Detector de Identificadores - DNI, NIE, NUSS, teléfonos, emails, direcciones

/**
 * Detecta todos los identificadores en un texto
 * @param {string} text - Texto a analizar
 * @returns {Array} - Array de entidades detectadas
 */
export function detectIdentificadores(text) {
    const entities = [];
    let match;
    const seen = new Set();

    const addEntity = (entity) => {
        if (!entity || !entity.position) return;
        const key = `${entity.type}:${entity.subtype}:${entity.position.start}:${entity.position.end}`;
        if (seen.has(key)) return;
        seen.add(key);
        entities.push(entity);
    };

    // Explicit dotted personal initials, only next to an identity label.
    // Treat as a direct identifier, not a patient-name correspondence:
    // two occurrences of the same initials do not establish identity.
    const initialsRegex = /(?<![\p{L}\p{N}])(?:Paciente(?:[ \t]*:[ \t]*|[ \t]+)|Nombre(?:[ \t]+y[ \t]+apellidos)?[ \t]*:[ \t]*|(?:Dr\.|Dra\.)[ \t]+|Profesional[ \t]*:[ \t]*)((?:\p{L}\p{M}*\.[ \t]*){1,3}\p{L}\p{M}*\.)(?![ \t]*\p{L}\p{M}*\.)(?=$|[ \t\r\n,;:)\]/])/giu;
    while ((match = initialsRegex.exec(text)) !== null) {
        const value = match[1];
        if (!/^(?:\p{Lu}\p{M}*\.[ \t]*){1,3}\p{Lu}\p{M}*\.$/u.test(value)) continue;
        const start = match.index + match[0].lastIndexOf(value);
        // Bare "Paciente T. A. normal" or an explicit BP reading is a
        // clinical clause, not a labelled personal identity. Do not exempt
        // a name field, a professional title, or initials without this cue.
        const label = match[0].slice(0, match[0].lastIndexOf(value));
        const after = text.slice(start + value.length, start + value.length + 64);
        const pressure = /^[ \t]+(\d{2,3})[ \t]*\/[ \t]*(\d{2,3})(?:[ \t]+mmHg)?(?=$|[ \t\r\n,.;:)\]])/iu.exec(after);
        const pressureCue = pressure !== null && Number(pressure[1]) >= 40 &&
            Number(pressure[1]) <= 300 && Number(pressure[2]) >= 20 &&
            Number(pressure[2]) < Number(pressure[1]) &&
            !/^[ \t]*\//u.test(after.slice(pressure[0].length));
        if (/^paciente[ \t]+$/iu.test(label) && /^T\.[ \t]*A\.$/u.test(value) &&
            (pressureCue || /^[ \t]+normal(?:es)?(?=$|[ \t\r\n,.;:)\]])/iu.test(after))) continue;
        addEntity({
            type: 'IDENTIFICADOR',
            subtype: 'iniciales_identificativas',
            text: value,
            original: value,
            position: { start, end: start + value.length },
            confidence: 0.95
        });
    }

    // DNI: 8 dígitos + letra
    const dniRegex = /\b\d{8}[A-Za-z]\b/g;
    while ((match = dniRegex.exec(text)) !== null) {
        addEntity({
            type: 'IDENTIFICADOR',
            subtype: 'dni',
            text: match[0],
            original: match[0],
            position: { start: match.index, end: match.index + match[0].length },
            confidence: 0.99
        });
    }

    // NIE: X/Y/Z + 7 dígitos + letra
    const nieRegex = /\b[XYZxyz]\d{7}[A-Za-z]\b/g;
    while ((match = nieRegex.exec(text)) !== null) {
        addEntity({
            type: 'IDENTIFICADOR',
            subtype: 'nie',
            text: match[0],
            original: match[0],
            position: { start: match.index, end: match.index + match[0].length },
            confidence: 0.99
        });
    }

    // NUSS: 12 dígitos
    const nussRegex = /\b\d{12}\b/g;
    while ((match = nussRegex.exec(text)) !== null) {
        addEntity({
            type: 'IDENTIFICADOR',
            subtype: 'nuss',
            text: match[0],
            original: match[0],
            position: { start: match.index, end: match.index + match[0].length },
            confidence: 0.85
        });
    }

    // NUSS con formato: XX/XXXXXXXX/XX
    const nussFormatRegex = /\b\d{2}\/\d{8}\/\d{2}\b/g;
    while ((match = nussFormatRegex.exec(text)) !== null) {
        addEntity({
            type: 'IDENTIFICADOR',
            subtype: 'nuss',
            text: match[0],
            original: match[0],
            position: { start: match.index, end: match.index + match[0].length },
            confidence: 0.95
        });
    }

    // NUSS con espacios: "12 12345678 90"
    const nussSpacedRegex = /\b\d{2}\s+\d{8}\s+\d{2}\b/g;
    while ((match = nussSpacedRegex.exec(text)) !== null) {
        addEntity({
            type: 'IDENTIFICADOR',
            subtype: 'nuss',
            text: match[0],
            original: match[0],
            position: { start: match.index, end: match.index + match[0].length },
            confidence: 0.90
        });
    }

    // DNI/NIF/NIE después de etiqueta: formatos documentales acotados.
    // Se captura SOLO el valor (compacto, con guiones/espacios admitidos),
    // nunca el resto de la línea ni la frase clínica que siga.
    const docValuePattern = '(?:(?:[XYZxyz][\\s\\-]?\\d{7}|\\d{4}[\\s\\-]?\\d{4})[\\s\\-]?[A-Za-z]|[A-Za-z]{0,3}[\\s\\-]?\\d{4,}[A-Za-z0-9/\\-]*)';
    const docLabelRegex = new RegExp(
        `\\b(?:Documento|DNI|NIF|NIE)\\s*:?\\s*(${docValuePattern})(?=$|[^\\p{L}\\p{N}])`,
        'giu'
    );
    while ((match = docLabelRegex.exec(text)) !== null) {
        const doc = match[1].trim();
        if (doc.length > 0) {
            const startPos = match.index + match[0].lastIndexOf(doc);
            addEntity({
                type: 'IDENTIFICADOR',
                subtype: 'dni',
                text: doc,
                original: doc,
                position: { start: startPos, end: startPos + doc.length },
                confidence: 0.95
            });
        }
    }

    // Explicit identity codes only. A clinical code without an identity label
    // is not evidence of a person or institution. Do not infer associations.
    const identityCodeRegex = /\b(?:(?:c(?:ó|o\u0301?)digo|identificador|ID)[ \t]+(?:(?:de|del)[ \t]+(?:la[ \t]+)?)?(?:paciente|profesional|centro)|(?:centro|profesional)[ \t]+fictici[oa]|paciente[ \t]+identificad[oa][ \t]+como|n(?:ú|u\u0301?)mero[ \t]+de[ \t]+colegiad[oa])(?:[ \t]*[:\-][ \t]*|[ \t]+)(?=[A-Z0-9_/-]{4,64}(?![A-Z0-9_/-]))(?=[A-Z0-9_/-]*\d)([A-Z0-9]+(?:[_/-][A-Z0-9]+)*)(?![\p{L}\p{N}_/-])/giu;
    while ((match = identityCodeRegex.exec(text)) !== null) {
        const code = match[1];
        const start = match.index + match[0].lastIndexOf(code);
        addEntity({
            type: 'IDENTIFICADOR',
            subtype: 'codigo_identidad',
            text: code,
            original: code,
            position: { start, end: start + code.length },
            confidence: 0.98
        });
    }

    // Passport: explicit documentary label and one bounded alphanumeric
    // code, never the subsequent clinical clause. No country inference.
    const passportRegex = /\b(?:pasaporte|passport)(?:[ \t]+(?:fictici[oa]|n[úu]mero|n[º°]|number))?[ \t]*[:.\-]?[ \t]*(?=[A-Z0-9/-]{5,40}(?![A-Z0-9/-]))(?=[A-Z0-9/-]*\d)([A-Z0-9]+(?:[-/][A-Z0-9]+)*)(?![\p{L}\p{N}/-])/giu;
    while ((match = passportRegex.exec(text)) !== null) {
        const code = match[1];
        const start = match.index + match[0].lastIndexOf(code);
        addEntity({
            type: 'IDENTIFICADOR',
            subtype: 'pasaporte',
            text: code,
            original: code,
            position: { start, end: start + code.length },
            confidence: 0.98
        });
    }

    // NHC (Historia Clínica). Separadores admitidos entre etiqueta y valor
    // (dos puntos, guion, espacios) y dentro del código; se captura solo el
    // código alfanumérico acotado, no texto clínico posterior.
    const nhcLabelPattern = '(?:NHC|N\\.H\\.C\\.|N[º°]?\\s*Historia(?:\\s+Cl[ií]nica)?|Historia(?:\\s+Cl[ií]nica)?|H\\.?C\\.?)';
    const nhcCodePattern = '([A-Z0-9][A-Z0-9/.\\-]*\\d[A-Z0-9/.\\-]*)';
    const nhcRegex = new RegExp(`\\b${nhcLabelPattern}\\s*[:.\\-]?\\s*${nhcCodePattern}\\b`, 'giu');
    while ((match = nhcRegex.exec(text)) !== null) {
        const code = match[1].trim();
        const startPos = match.index + match[0].lastIndexOf(code);
        addEntity({
            type: 'IDENTIFICADOR',
            subtype: 'nhc',
            text: code,
            original: code,
            position: { start: startPos, end: startPos + code.length },
            confidence: 0.95
        });
    }

    // NHC con separadores: "2024/089756", "2023-456789", etc.
    const nhcFormatRegex = new RegExp(
        `\\b${nhcLabelPattern}\\s*[:.\\-]?\\s*([A-Z0-9]{2,}[/\\-][A-Z0-9]{3,}|\\d{4}[/\\-]\\d{5,8})\\b`,
        'giu'
    );
    while ((match = nhcFormatRegex.exec(text)) !== null) {
        const code = match[1];
        const startPos = match.index + match[0].lastIndexOf(code);
        addEntity({
            type: 'IDENTIFICADOR',
            subtype: 'nhc',
            text: code,
            original: code,
            position: { start: startPos, end: startPos + code.length },
            confidence: 0.96
        });
    }

    // Códigos NHC sin etiqueta explícita
    const nhcLooseRegex = /\b\d{4}[\/\-]\d{5,8}\b/g;
    while ((match = nhcLooseRegex.exec(text)) !== null) {
        addEntity({
            type: 'IDENTIFICADOR',
            subtype: 'nhc',
            text: match[0],
            original: match[0],
            position: { start: match.index, end: match.index + match[0].length },
            confidence: 0.90
        });
    }

    // Tarjeta sanitaria: CIP/SIP/TIS/TSI/TS con etiqueta. Separadores
    // admitidos entre etiqueta y valor y dentro del código; solo variantes
    // alfanuméricas acotadas con dígitos.
    const tarjetaSanitariaRegex = new RegExp(
        '\\b(?:CIP|SIP|TIS|TSI|TS|Tarjeta\\s+Sanitaria|N[úu]mero\\s+de\\s+Tarjeta\\s+Sanitaria)(?:[ \\t]+auton(?:ó|o\\u0301?)mic[oa])?' +
            '\\s*[:.\\-]?\\s*([A-Z]{0,4}[\\s\\-]?\\d(?:[\\s\\-]?\\d){5,15}[A-Z0-9]{0,4})\\b',
        'giu'
    );
    while ((match = tarjetaSanitariaRegex.exec(text)) !== null) {
        const codigo = match[1].trim();
        const startPos = match.index + match[0].lastIndexOf(codigo);
        addEntity({
            type: 'IDENTIFICADOR',
            subtype: 'tarjeta_sanitaria',
            text: codigo,
            original: codigo,
            position: { start: startPos, end: startPos + codigo.length },
            confidence: 0.93
        });
    }

    // Teléfonos españoles
    const telefonoRegex = /\b(?:\+34\s?)?[679]\d{2}[\s\.\-]?\d{3}[\s\.\-]?\d{3}\b/g;
    while ((match = telefonoRegex.exec(text)) !== null) {
        addEntity({
            type: 'IDENTIFICADOR',
            subtype: 'telefono',
            text: match[0],
            original: match[0],
            position: { start: match.index, end: match.index + match[0].length },
            confidence: 0.95
        });
    }

    // Teléfonos con etiqueta
    const telLabelRegex = /(?:Tel[eé]fono|Tfno|M[oó]vil|Tel)\s*:?\s*([\d\s\.\-\+]+)/gi;
    while ((match = telLabelRegex.exec(text)) !== null) {
        const tel = match[1].trim();
        if (tel.length >= 9) {
            const startPos = match.index + match[0].indexOf(tel);
            addEntity({
                type: 'IDENTIFICADOR',
                subtype: 'telefono',
                text: tel,
                original: tel,
                position: { start: startPos, end: startPos + tel.length },
                confidence: 0.90
            });
        }
    }

    // Emails
    const emailRegex = /\b[A-Za-z0-9._%+\-]+@[A-Za-z0-9.\-]+\.[A-Za-z]{2,}\b/g;
    while ((match = emailRegex.exec(text)) !== null) {
        addEntity({
            type: 'IDENTIFICADOR',
            subtype: 'email',
            text: match[0],
            original: match[0],
            position: { start: match.index, end: match.index + match[0].length },
            confidence: 0.99
        });
    }

    // Emails con etiqueta
    const emailLabelRegex = /(?:Email|Correo|E-mail)\s*:?\s*([^\s,\n\r]+@[^\s,\n\r]+)/gi;
    while ((match = emailLabelRegex.exec(text)) !== null) {
        const email = match[1].trim();
        const startPos = match.index + match[0].indexOf(email);
        addEntity({
            type: 'IDENTIFICADOR',
            subtype: 'email',
            text: email,
            original: email,
            position: { start: startPos, end: startPos + email.length },
            confidence: 0.95
        });
    }

    // OBS-RCC-02: extend only explicit comma-delimited dwelling ordinals,
    // never arbitrary sentence boundaries. Postal code/locality are handled
    // by their existing recognizers.
    const extendDwellingOrdinal = (start, value) => {
        if (!/,[ \t]*(?:(?:piso|planta)[ \t]+)?\d{1,3}$/iu.test(value)) return value;
        const tail = text.slice(start + value.length, start + value.length + 100);
        const suffix = /^\.[ºª°](?:[ \t]+(?:[A-Z](?![\p{L}\p{N}])|planta\b))?(?:[ \t]*,[ \t]*(?:puerta|portal|escalera|bloque)[ \t]+(?:\d{1,3}[A-Z]?|[A-Z])(?=$|[^\p{L}\p{N}])){0,3}(?=[ \t]*(?:[.,;\r\n]|$))/iu.exec(tail);
        return suffix ? value + suffix[0] : value;
    };

    // Direcciones
    const direccionRegex = /\b(?:Calle|C\/|Avda\.?|Avenida|Plaza|Pza\.?|Paseo|Camino)\s+[^\n\r\.]{3,120}/gi;
    while ((match = direccionRegex.exec(text)) !== null) {
        const dir = extendDwellingOrdinal(match.index, match[0]);
        addEntity({
            type: 'UBICACION',
            subtype: 'direccion',
            text: dir,
            original: dir,
            position: { start: match.index, end: match.index + dir.length },
            confidence: 0.97
        });
    }

    // Direcciones con etiqueta
    const dirLabelRegex = /(?:Direcci[oó]n|Domicilio)\s*:\s*([^\n\r\.]{5,140})/gmi;
    while ((match = dirLabelRegex.exec(text)) !== null) {
        const rawDir = match[1].trim();
        if (rawDir.length > 5) {
            const startPos = match.index + match[0].indexOf(rawDir);
            const dir = extendDwellingOrdinal(startPos, rawDir);
            addEntity({
                type: 'UBICACION',
                subtype: 'direccion',
                text: dir,
                original: dir,
                position: { start: startPos, end: startPos + dir.length },
                confidence: 0.98
            });
        }
    }

    // Códigos Postales
    const cpRegex = /\b(?:C\.?P\.?\s*:?\s*)?(\d{5})\b/g;
    while ((match = cpRegex.exec(text)) !== null) {
        const cp = match[1] || match[0];
        const cpNum = parseInt(cp.replace(/\D/g, ''));
        if (cpNum >= 1000 && cpNum <= 52999) {
            addEntity({
                type: 'IDENTIFICADOR',
                subtype: 'codigo_postal',
                text: match[0],
                original: match[0],
                position: { start: match.index, end: match.index + match[0].length },
                confidence: 0.80
            });
        }
    }

    // Códigos administrativos/visados (VD2024-SEV-00234, REF-2024-12345, etc.)
    const codigoAdminRegex = /\b[A-Z]{2,4}[0-9]{2,4}[\-_][A-Z]{2,4}[\-_][0-9]{4,6}\b/g;
    while ((match = codigoAdminRegex.exec(text)) !== null) {
        addEntity({
            type: 'IDENTIFICADOR',
            subtype: 'codigo_admin',
            text: match[0],
            original: match[0],
            position: { start: match.index, end: match.index + match[0].length },
            confidence: 0.90
        });
    }

    // Códigos con etiqueta (Código visado:, Referencia:, etc.)
    const codigoLabelRegex = /(?:C[oó]digo\s*(?:visado|expediente|referencia)?|Visado|Referencia|Ref\.?|Expediente)\s*:\s*([A-Z0-9][\w\-\/]+)/gi;
    while ((match = codigoLabelRegex.exec(text)) !== null) {
        const codigo = match[1].trim();
        if (codigo.length >= 5) {
            const startPos = match.index + match[0].indexOf(codigo);
            addEntity({
                type: 'IDENTIFICADOR',
                subtype: 'codigo_admin',
                text: codigo,
                original: codigo,
                position: { start: startPos, end: startPos + codigo.length },
                confidence: 0.92
            });
        }
    }

    // Número de colegiado: "Colegiado: 28/123456"
    const colegiadoRegex = /\b(?:Colegiado|Col\.?|N[º°]?\s*Coleg\.?)\s*:?\s*(\d{2}\/\d{5,6}|\d{6,8})/gi;
    while ((match = colegiadoRegex.exec(text)) !== null) {
        addEntity({
            type: 'IDENTIFICADOR',
            subtype: 'colegiado',
            text: match[0],
            original: match[0],
            position: { start: match.index, end: match.index + match[0].length },
            confidence: 0.95
        });
    }

    return entities;
}

export default { detectIdentificadores };
