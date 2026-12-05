const promotions=require('../models/promotion.model');
const {id,httpError}=require('../utils/booking-time');
const {conflict}=require('../services/booking.service');
const url='/chu-he-thong/khuyen-mai';
async function list(req,res){return res.render('owner/promotions/index',{pageTitle:'Duyệt khuyến mãi',versions:await promotions.list()});}
async function decide(req,res){
  if(!['approve','reject'].includes(req.body.decision))throw httpError(422,'Quyết định không hợp lệ.');
  const decision=req.body.decision==='approve'?'APPROVED':'REJECTED';
  const note=typeof req.body.reason==='string'?req.body.reason.trim():'';
  if(note.length>1000||(!note&&decision==='REJECTED'))throw httpError(422,'Nhập lý do từ chối; nội dung tối đa 1.000 ký tự.');
  try{await promotions.decide(id(req.params.id),req.user.id,decision,note);}catch(e){throw conflict(e);}
  req.setFlash('success','Đã lưu quyết định khuyến mãi.');return res.redirect(303,url);
}
async function toggle(req,res){
  if(!['0','1'].includes(req.body.enabled))throw httpError(422,'Trạng thái bật/tắt không hợp lệ.');
  await promotions.toggle(id(req.params.id),req.user.id,req.body.enabled==='1');
  req.setFlash('success','Đã cập nhật trạng thái chương trình.');return res.redirect(303,url);
}
module.exports={list,decide,toggle};
