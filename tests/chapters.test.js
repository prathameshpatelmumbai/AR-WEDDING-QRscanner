import {describe,it,expect} from 'vitest';
import {InvitationStateMachine,AR_STATES} from '../src/ar/stateMachine.js';

describe('Three invitation chapters',()=>{
 it('defaults to 15 seconds between chapters',()=>{
  const sm=new InvitationStateMachine();expect(sm.durations.page2Delay).toBe(15);expect(sm.durations.page3Delay).toBe(15);
 });
 it('pauses a haldi page turn on strict tracking loss and resumes it without skipping',()=>{
  const sm=new InvitationStateMachine();sm.jumpToPage2();sm.update(.1);const before=sm.getSnapshot().page2FlipProgress;
  sm.onTargetLost();for(let i=0;i<30;i++)sm.update(.1);
  expect(sm.getSnapshot().page2FlipProgress).toBe(before);sm.onTargetFound();sm.update(.1);
  expect(sm.getSnapshot().page2FlipProgress).toBeGreaterThan(before);
 });
 it('keeps the reading interval at 15 elapsed seconds on slow frames',()=>{
  const sm=new InvitationStateMachine();sm.jumpToPage2();sm.setState(AR_STATES.PAGE2_ACTIVE);
  for(let i=0;i<29;i++)sm.update(.5);
  expect(sm.state).toBe(AR_STATES.PAGE2_ACTIVE);sm.update(.5);expect(sm.state).toBe(AR_STATES.PAGE3_OPEN);
 });
 it('replay and rescan clear both later page turns',()=>{
  const sm=new InvitationStateMachine();sm.jumpToPage3();for(let i=0;i<20;i++)sm.update(.1);
  expect(sm.state).toBe(AR_STATES.PAGE3_ACTIVE);expect(sm.getSnapshot().pageNumber).toBe(3);
  sm.replay();expect(sm.getSnapshot().page2FlipProgress).toBe(0);expect(sm.getSnapshot().page3FlipProgress).toBe(0);
  sm.jumpToPage3();sm.resetToScanning();expect(sm.getSnapshot().isVisible).toBe(false);expect(sm.getSnapshot().pageNumber).toBe(1);
 });
});
