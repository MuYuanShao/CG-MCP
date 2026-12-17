"""仅解析本机日常GET导出的真实XLSX，检查76字段、本人范围及字符串单元格。"""
from pathlib import Path
import json
import zipfile
import xml.etree.ElementTree as ET

root = Path(__file__).resolve().parents[2]
folder = root / 'output/d04'
evidence = json.loads((folder / 'restart-api-evidence.json').read_text(encoding='utf8'))
export = evidence['legacyExport']
result = {'passed': False, 'skipped': not export['available']}
if export['available']:
    metadata = json.loads((folder / 'contract-metadata.json').read_text(encoding='utf8'))
    ns = {'s': 'http://schemas.openxmlformats.org/spreadsheetml/2006/main'}
    with zipfile.ZipFile(folder / 'restart-authorized.xlsx') as book:
        shared = [''.join(node.itertext()) for node in ET.fromstring(book.read('xl/sharedStrings.xml')).findall('s:si', ns)] if 'xl/sharedStrings.xml' in book.namelist() else []
        sheet = ET.fromstring(book.read('xl/worksheets/sheet1.xml'))
        assert not sheet.findall('.//s:f', ns), '导出不得包含公式'
        rows = []
        for row in sheet.findall('s:sheetData/s:row', ns):
            values = []
            for cell in row.findall('s:c', ns):
                assert cell.get('t') in ('s', 'inlineStr'), '所有单元格必须保留为字符串'
                values.append(shared[int(cell.find('s:v', ns).text)] if cell.get('t') == 's' else ''.join(cell.find('s:is', ns).itertext()))
            rows.append(values)
        expected_columns = sum(field['exportable'] for field in metadata['catalogFields']) + 1
        assert len(rows[0]) == expected_columns == 76
        assert len(rows) == export['expectedRows'] + 1
        assert {row[0] for row in rows[1:]} == set(export['expectedIds'])
        assert not {'pendingChanges', 'approvalStep'} & set(rows[0])
        assert {'listingPricePrep', 'purchasePrice', 'retailPrice', 'approvalDate', 'reEntryAllowed'} <= set(rows[0])
        result.update(passed=True, columns=76, rows=len(rows) - 1, formulas=0, stringCells=True, scope='testMCP本人授权')
(folder / 'restart-export-evidence.json').write_text(json.dumps(result, ensure_ascii=False, indent=2), encoding='utf8')
print(json.dumps(result, ensure_ascii=False))
