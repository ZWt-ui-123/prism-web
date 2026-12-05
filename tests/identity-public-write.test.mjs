import test from 'node:test';
import assert from 'node:assert/strict';
import {resolveIdentity,requirePermission} from '../server/identity.mjs';

test('公网演示写入需显式开关，管理操作仍要求管理员',()=>{
  const req={headers:{}};
  const locked=resolveIdentity(req,{env:{PRISM_PUBLIC_MODE:'true'}});
  assert.equal(locked.canWrite,false);
  assert.throws(()=>requirePermission(locked,'write'),e=>e.status===401);

  const demo=resolveIdentity(req,{env:{PRISM_PUBLIC_MODE:'true',PRISM_PUBLIC_WRITE:'true'}});
  assert.equal(demo.canWrite,true);
  assert.equal(demo.authenticated,false);
  assert.doesNotThrow(()=>requirePermission(demo,'write'));
  assert.throws(()=>requirePermission(demo,'publish'),e=>e.status===403);
  assert.throws(()=>requirePermission(demo,'admin'),e=>e.status===403);
});

test('本地模式保持原有写入行为，管理员令牌仍可提升权限',()=>{
  const local=resolveIdentity({headers:{}},{env:{}});
  assert.equal(local.canWrite,true);
  const admin=resolveIdentity({headers:{'x-prism-admin-token':'secret'}},{env:{PRISM_PUBLIC_MODE:'true',PRISM_ADMIN_TOKEN:'secret'}});
  assert.equal(admin.role,'admin');
  assert.equal(admin.canWrite,true);
  assert.doesNotThrow(()=>requirePermission(admin,'publish'));
});
