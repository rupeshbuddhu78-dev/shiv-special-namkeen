export function createOtpSendHandler(sendOtp, purpose = 'registration') {
  return (req, res) => sendOtp(req, res, purpose);
}
