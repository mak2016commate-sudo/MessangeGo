// zsign-fixes.cjs <папка zsign>: правки библиотеки подписи, чтобы её подпись совпадала с тем, что делает codesign от Apple.
// Каждая правка обязана найти своё место ровно один раз — иначе сборка останавливается.
const fs = require('fs'), path = require('path');
const root = process.argv[2];
const edit = (file, pairs) => {
  const f = path.join(root, file);
  let s = fs.readFileSync(f, 'utf8');
  const crlf = s.includes('\r\n');
  s = s.replace(/\r\n/g, '\n');
  for (const [a, b] of pairs) {
    if (s.split(a).length !== 2) throw new Error(`${file}: ожидал ровно одно место: ${a.slice(0, 70)}`);
    s = s.split(a).join(b);
  }
  fs.writeFileSync(f, crlf ? s.replace(/\n/g, '\r\n') : s);
};

// 1. профиль: при removeProvision=false его не клали в приложение, при true — клали и тут же удаляли
edit('src/bundle.cpp', [['\t\tif (bRemoveProvision) {\n', '\t\tif (!bRemoveProvision) {\n']]);

// 2. права в DER: Apple ждёт обёртку 0x70 { версия 1, словарь 0xb0 }, а не голый набор 0x31; ключи по порядку, true = 0xff
edit('src/signing.cpp', [
  ['strOutput.append(1, data.as_bool() ? 1 : 0);', 'strOutput.append(1, data.as_bool() ? (char)0xff : (char)0);'],
  ['\t\tdata.get_keys(arrKeys);\n', '\t\tdata.get_keys(arrKeys);\n\t\tstd::sort(arrKeys.begin(), arrKeys.end());\n'],
  ['\t\tstrOutput.append(1, 0x31);\n', '\t\tstrOutput.append(1, (char)0xb0);\n'],
  ['\tstring strRawEntitlementsData = _DER(jvInfo);\n', `\tstring strDerBody("\\x02\\x01\\x01", 3);
\tstrDerBody += _DER(jvInfo);
\tstring strRawEntitlementsData(1, 0x70);
\t_DERLength(strRawEntitlementsData, strDerBody.size());
\tstrRawEntitlementsData += strDerBody;
`],
  ['#include <openssl/sha.h>\n', '#include <openssl/sha.h>\n#include <algorithm>\n'],
  // 4. одна подпись SHA-256: хеш берём от неё, а не от пустой второй
  [`	size_t cdHashSize = strCodeDirectorySlotSHA1.size();
	jvHashes["cdhashes"][0].assign_data(strCodeDirectorySlotSHA1.data(), cdHashSize);
	jvHashes["cdhashes"][1].assign_data(strAltnateCodeDirectorySlot256.data(), cdHashSize);
`, `	size_t cdHashSize = strCodeDirectorySlotSHA1.size();
	if (strAltnateCodeDirectorySlot.empty()) {
		ZSHA::SHA256(strCodeDirectorySlot, strAltnateCodeDirectorySlot256);
		jvHashes["cdhashes"][0].assign_data(strAltnateCodeDirectorySlot256.data(), cdHashSize);
	} else {
		jvHashes["cdhashes"][0].assign_data(strCodeDirectorySlotSHA1.data(), cdHashSize);
		jvHashes["cdhashes"][1].assign_data(strAltnateCodeDirectorySlot256.data(), cdHashSize);
	}
`],
]);

// 3. флаги программы: «главная» — всегда, «отладочная» — только если get-task-allow действительно true
edit('src/archo.cpp', [
  [`		if (pSignAsset->m_bAdhoc || pSignAsset->m_bSingleBinary) {
			uExecSegFlags = CS_EXECSEG_MAIN_BINARY;
		}
`, `		uExecSegFlags = CS_EXECSEG_MAIN_BINARY;
`],
  [`	if (NULL != strstr(strEntitlementsSlot.data() + 8, "<key>get-task-allow</key>")) {
		// TODO: Check if get-task-allow is actually set to true
`, `	jvalue jvEntitlements;
	if (IsExecute() && !pSignAsset->m_strEntitleData.empty()) {
		jvEntitlements.read_plist(pSignAsset->m_strEntitleData);
	}
	if (jvEntitlements.has("get-task-allow") && jvEntitlements["get-task-allow"].as_bool()) {
`],
]);

// 4. только SHA-256, как у Xcode для iOS 11 и новее
edit('swift/zsign.mm', [['\tbool bSHA256Only = false;\n', '\tbool bSHA256Only = true;\n']]);
console.log('правки библиотеки подписи внесены');
