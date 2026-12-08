model "Shed"

# GH #589 fixture: a to-do view fed by one trigger (`from`) and kept current by three events
# (`updates from`), two inside its own storyline and one ("Loan Written Off") outside it.
# The *.main.svg files beside this one are what main rendered before `updates from` links were
# drawn (em 1.24.0); test/updatesFrom.test.ts compares --hide-updates-from output against them.

persona Neighbor
persona Steward

context Loans

storyline "Lend a tool" {
  slice "Check Out Tool" {
    ui Checkout @Neighbor
    command Check Out Tool { loanId: LoanId, dueDate: Date }
    event Tool Checked Out @Loans { loanId: LoanId, dueDate: Date }
  }
  slice "Extend Loan" {
    ui Extend @Neighbor
    command Extend Loan { loanId: LoanId, dueDate: Date }
    event Loan Extended @Loans { loanId: LoanId, dueDate: Date }
  }
  slice "Return Tool" {
    ui Return @Neighbor
    command Return Tool { loanId: LoanId }
    event Tool Returned @Loans { loanId: LoanId }
  }
}

storyline "Write off a loan" {
  slice "Write Off Loan" {
    ui Write Off @Steward
    command Write Off Loan { loanId: LoanId }
    event Loan Written Off @Loans { loanId: LoanId }
  }
}

storyline "Chase an overdue loan" {
  slice "Overdue Loans To Notify" {
    view Overdue Loans To Notify from "Tool Checked Out" updates from "Loan Extended", "Tool Returned", "Loan Written Off" { loanId: LoanId, dueDate: Date }
  }
  slice "Send Overdue Notice" {
    processor Overdue Notifier from "Overdue Loans To Notify"
    command Send Overdue Notice { loanId: LoanId }
    event Overdue Notice Sent @Loans { loanId: LoanId }
  }
  slice "Notices Sent" {
    view Notices Sent from "Overdue Notice Sent" updates from "Loan Extended" { loanId: LoanId }
    ui Notices @Steward
  }
}
