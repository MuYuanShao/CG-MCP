import {sha256} from '@noble/hashes/sha256';
import {bytesToHex} from '@noble/hashes/utils';
// LAN HTTP也能计算原文件摘要；不依赖crypto.subtle或修改原始字节。
export const fileSha256=(bytes:ArrayBuffer)=>bytesToHex(sha256(new Uint8Array(bytes)));
