import {expect,it,vi} from 'vitest';
import {fileSha256} from './fileSha256';
it('matches known SHA-256 vectors without Web Crypto or randomUUID on LAN HTTP',()=>{
 vi.stubGlobal('crypto',{});try{expect(fileSha256(new ArrayBuffer(0))).toBe('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');expect(fileSha256(new TextEncoder().encode('abc').buffer)).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');}finally{vi.unstubAllGlobals();}
});
